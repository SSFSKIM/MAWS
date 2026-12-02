# An app session follows its terminal session to the background host (2026-12-01)

> **Ticket:** board ticket #940, "Lane A: an app session follows its terminal session moved to the background host (← in the terminal)".
>
> **Root:** `docs/charter.md`. **Child:** the UX wave (§3, "The UX wave"), board ticket 940; it has no C-number. **Parent pin:** the charter's blob `254d00aa419ca4504aa17c4582d583837fca6990`, read at master `03aef00536b0747391b71b0c8507e1e283d44436`. This document amends X1 (the session record) additively, X2 (the wire) additively and the charter's holder rule, each by a dated line that M1 commits to the charter ("The charter's entry" below). D-1 binds: the engine is read, never patched.
>
> **Written against:** branch `ux-wave/continued-session` at that master commit. Every statement below about what the code does was read there and names its file and symbol. The design input was a findings brief written at master `d7715642`; where the code disagreed with it, the code won, and Decision Log 3 lists each place.
>
> **The other side:** sminos 1.71.1 (the doperpowers repository, pull request 682, branch `ux-wave/bg-move`), whose bridge says when a session left its process. What MAWS relies on from it is under Terms, "The bridge's contract".

## Purpose

A person works in a terminal session that MAWS shows and drives. They press ← ("for agents") in that terminal, or run `/background`. The engine then moves the conversation to its background host: a new process, under a new session id, that carries the conversation on. After ← the terminal's own process stays up only as a viewer of it; `/background` ends it.

Today MAWS does not follow. The row the person was looking at goes quiet and reads idle, its transcript stops where the move happened, and a message sent from MAWS is refused ("Not sent: the session moved to the background…") or, a moment later, would resume the old conversation in a second process. When the person next types in the terminal, a second row appears under the first, drawn as its fork.

After this work the app session follows the move, on the machine the session runs on. It stays one row, with the same open pane, draft and reading place. Its transcript carries on from where it was. Messages sent from MAWS reach the conversation in its new process, in the order they were sent, and a message that was on its way when the move happened is sent again there instead of being lost, and never twice. No second row appears. A person watching from another machine still sees the old row replaced by a new one; keeping the row there is separate work (Design §7).

To see it working: the `e2e:lane-a` group plays a recorded move against a running MAWS (M5), and the fixtures it plays were recorded from the real engine (M0). The owner's own check is to press ← in a terminal session shown in MAWS, send a message from MAWS, and see it answered in the same row.

## Progress

- [x] (2026-12-01) The owner approved the design: proceed now, M0 to M5 first, and other machines' viewers last and separately.
- [x] (2026-12-01) This document written against master `03aef0053`, and reread by its author (step 2 of execspec).
- [x] (2026-12-01) The owner ruled on the three open forks: the glyph stays, the three strings are used as written, the transcript gets no mark at the seam (Decision Log 4).
- [x] (2026-12-01) The independent spec review and the adversarial buildability review of the execution section: both returned needs-attention, nineteen findings between them, every one taken (Decision Log 5). The document was rewritten for them and reread by its author.
- [x] (2026-12-01) The second round of both reviews: most of the first round confirmed resolved; eight items fixed here, and other machines' viewers moved out to a ticket of their own (Decision Log 7 and 8). Reread by its author.
- [x] (2026-12-01) The third round: the send-order repair holds; four items on a resumed old session and on the order summaries arrive in, fixed by simplifying (Decision Log 9). Reread by its author.
- [x] (2026-12-01) The probe rig committed under `spikes/protocol-probe/bg-move/` (`2ffd77d33`), the prerequisite of M0. Not yet run from the repository.
- [x] (2026-12-01) M0 — The move on disk: fixtures and the open facts. Reviewed clean after two fix rounds (`2e9b682c6`..`f87f30b80`). None of the four stop conditions holds. `/background` parks nothing, and its exit is recognised as a handoff (Decision Log 10). The fork copies no sidecars, so `earlier` is built. `ai-title` carry, idle-job retirement and workflow files stay unrecorded. On engine 2.1.333 the stream-json engine refuses `/background`.
- [x] (2026-12-01) M1 — The wire's shapes, and the engine host's facts. Reviewed clean after two fix rounds (`17ef7b9b1`..`010074502`); `WIRE_MINOR` 72, 73 after master took 72. The registry now reads job states (2.1.333's ISO `updatedAt` had made every one unreadable), and an undecided `/background` exit is custody on X. Interfaces as built are under Interfaces and Dependencies.
- [x] (2026-12-01) M2 — The index: one record, re-pointed. Reviewed clean after three fix rounds (`fff8e2259`..`38ecb01eb`); class 1a and `unit:darwin` green on the head. The fixes closed a delete in the ← gap, Take over's early `released`, `/clear`'s family facts and the source's evidence handling. Recorded and not fixed: a root mismatch at a second hop (it guards a hypothetical engine). Interfaces as built are under Interfaces and Dependencies.
- [x] (2026-12-01) M3 — The transcript across the seam. Reviewed clean after two fix rounds (`ada8b5e7e`, fixes cherry-picked as `351e981a4`..`f7dc1a8a2` from a side worktree while M4 ran). Interfaces as built are under Interfaces and Dependencies.
- [x] (2026-12-01) M4 — Lane A across the move. Reviewed clean after two fix rounds (`0c4c76e3d`..`b3d9cdaa1`); class 1a green. The rounds closed the send's proof across a resync and a late answer, places held through retries, the `/background` gap before the re-point, controls bound to their engine id, and keys after an undo. Interfaces as built are under Interfaces and Dependencies.
- [x] (2026-12-02) M5 — The window, and the move end to end. Reviewed clean after four fix rounds (`69bfaaeff`..`47d961911`); class 1a and `e2e:desk-web` green, and on the Mac `e2e:lane-a` 48/48 with its three move cases and `e2e:remote` 35/35 at `47d961911`. Interfaces as built are under Interfaces and Dependencies.
- [x] (2026-12-02) The whole-branch review: the xhigh panel's 34 findings (9 fixed in `3fffe8787`..`422decb0f`, the rest shipped with or dismissed, Decision Log 11), then a confirming medium round whose two fixes are `56d3696f5` and `cb79ca441`; the coordinator read the last diff and closed the loop. Master merged for the hand-over. The retrospective is written.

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
- **Seam**: the place in X's file where it continued: the byte offset just past its `continued-in` row. X has **diverged** when a conversation row (a row with a `uuid`) has been written to it past the seam. Bookkeeping rows (`last-prompt`, `cost-state`), which carry no `uuid`, are not a divergence.
- **Described transcript**: the transcript whose facts (path, size, title, last line) a record holds. It is normally the record's own engine session's. Between the move and the creation of the successor's transcript (its first prompt, after an idle move; "What the engine does") it is still X's.
- **Re-point**: to change which engine session an app session names, keeping the app session.

**The bridge's contract** (sminos 1.71.1; `sminos/hooks/mods/bridge-moved.tsx` and `bridge.tsx` there). MAWS relies on exactly this:

- The state stream says `{type: 'session', phase: 'moved'}` once the bridge learns its session left, and again with `successor`, `alias` and `socket` as each becomes known.
- The stream's snapshot carries the same under `sessionInfo.moved`, also after a resync.
- A `deliver` posted after that is answered `{ok: false, code: 'moved', error, successor?}`. The bridge answers this before it looks at its mark of keys already taken, so the answer says only that **this post** did not enter.
- A send the bridge had taken and not entered settles on the stream as `{type: 'delivered', key, outcome: 'refused', code: 'moved', successor?}`, exactly once. A delivery has one fate: a key the stream names refused never entered.
- `GET /status` of the old bridge does not change: it still answers `ready` with the old session id (the registry probe's report). The move is never read from `/status`.

## What the engine does

Recorded on engine 2.1.333 by the probe rig (`spikes/protocol-probe/bg-move/`, whose `scenarios.py fixtures` makes every committed set again); M0's answers, each with the fixture set that shows it, are in `spikes/protocol-probe/findings-uxwave-940-bg-move.txt`, and `spikes/protocol-probe/bg-move.test.mjs` holds the sets to them. Times are after the key that makes the move (← here; Enter after `/background` below) and are **first observations**: a watcher read the registry, the jobs, the transcripts' existence and X's tail every 5 ms through each move, so "by t" means first seen at the poll at t. A record's own timestamps are named as such, and the order in which two files reached disk inside one poll was not measured. The table is the sixteen idle ← runs.

| When | What happens |
|---|---|
| by 16 to 88 ms | `jobs/J/state.json` naming `sessionId: Y`, and the terminal's registry record, keeping `sessionId: X` and `kind: 'interactive'`, with `parkedJobId: J` (J is Y's first eight characters), first seen in the same poll in fifteen runs, the job's state one poll earlier in one; the parked record is never seen first. Their own stamps: the record's `updatedAt` is 1 to 11 ms after the job's `createdAt`. |
| 0.34 to 0.61 s | X's transcript has `{"type":"continued-in","timestamp":…,"sessionId":X,"continuedInSessionId":Y}` (its own timestamp 0.34 to 0.62 s). In every run only rows with no `uuid` follow it: `last-prompt` and `cost-state` (and a `file-history-snapshot` after `/background`). |
| 0.73 to 2.05 s | The daemon's worker `--session-id Y --fork-session --resume <X's transcript>` has its record `{sessionId: Y, kind: 'bg', jobId: J}`, and Y's bridge listens at `<sminos home>/bridge/Y.sock`. A spare worker's record, `spare: true` under its own id, is first seen at 0.70 to 2.76 s, before the worker's in half the runs and after it in the other half. |
| 0.3 to 5 s | X's bridge notices, on its next heartbeat (5 s cadence) or at once on a `deliver`, and says `session` `moved`; it names the successor 0.24 to 10.5 s after that. A `deliver` it took in the moment of the move settles on its stream `refused`, code `moved`, before the bridge has a successor to name. |
| the worker's first write | `Y.jsonl` is created. After an idle ← that is Y's first turn: a prompt sent to it, or a background agent's end (its notification starts the turn). After a move a running turn delayed or cut off, the worker writes it before any prompt is sent to Y (below). |
| Enter or Esc in the agents view (the person returns) | The registry does not change: the terminal stays parked, the worker holds Y, and what the person then types reaches Y. ← pressed again changes nothing on disk. |

**A turn running at the move**, judged at a stated point of completion (the turn's end in the debug log of the process that finished it, no turn of the worker's open, then five seconds with no write to either transcript):

- *A tool running delays the move to the tool's end.* X writes a `system` row "Backgrounding after the current tool finishes…", and the move comes then: in the recorded run the job's state is first seen 5.366 s after ←, the parked record at 5.374 s, the row at 5.793 s and the worker's record at 6.242 s. The worker carries the turn on and ends it: Y's transcript is written before any prompt is sent to it (3.2 s after the worker's record), holding the turn's next reply and its `turn_duration`.
- *A request still waiting on the model delays the move to the reply.* The reply and its stop hooks' `stop_hook_summary` are written to X (the park 5.5 to 5.8 s after ←); the `stop_hook_summary` is not copied to Y (the next copied row's `parentUuid` skips it), and that turn gets no `turn_duration` in either transcript. Y's transcript is written before any prompt is sent to it (0.15 s after the worker's record), holding X's copied chain.
- *A reply partly streamed does not delay the move* (the park by 24 to 59 ms). The terminal's turn ends cut off and X keeps no part of the reply: its last conversation rows are the prompt and its attachments, then the `continued-in` row. The worker resumes the reply in Y, whose first rows of its own are a `system` `informational` row ("Continuing an interrupted response. Text before the interruption:" and the text), a meta user row quoting the partial output, and the reply; the turn ends in Y with a `turn_duration`. Y's transcript is created about a second after ←, before any prompt.
- *A background agent running at the move does not delay it:* it is interrupted in X's process and resumed by the worker under the same agent id, Y's `subagents/` holding a copy of its meta and a symbolic link to X's agent file, through which its later rows, under Y's session id, are written into X's folder.

**`/background` frees the terminal.** The `continued-in` row is written as for ←, then the terminal's process exits, and no record is ever parked: X's registry record goes with the process. In the four recorded runs, first seen after Enter: the job's state naming Y by 25 to 40 ms, the row by 406 to 455 ms, and in the same poll X's record, read again after the row was seen, still there (a positive observation in every run); X's record first missing 8 to 15 ms after the row's first sighting; the worker's record 224 to 337 ms after X's went. Only the transcript and the job's state say where the session went.

Y's transcript opens with bookkeeping rows (`custom-title` when X had one, `mode`, `permission-mode`, `atis-latch`, `tools-used`, `file-history-snapshot`, the new prompt's `queue-operation`), then **X's whole chain**: every row's `uuid`, `parentUuid` and `timestamp` unchanged and in order, with `sessionId` and `promptId` rewritten and `sessionKind: 'bg'` added, except the `stop_hook_summary` of a reply a delayed move waited for. The first new row's `parentUuid` is X's leaf. No row of Y has X as its `sessionId`. `session_id` is kept as X wrote it, and each copied assistant row gains `requestSessionId: X`, which X's own row does not carry; neither field says anything a reader of this design uses. The links are X's `continued-in` row, the parked record, and sminos's thread.

The fork leaves behind, in X's folder alone, a finished agent's transcript and meta, a spilled tool result, and `custom-title.json`; it copies only a running agent's meta, beside the link above. The task list is copied: the worker's list is `tasks/Y/`, written at the move with X's tasks, to which Y then adds its own. A durable scheduled job keeps `createdBySessionId: X`.

## What MAWS does today

Read in the code, with the engine facts above.

- **Discovery makes a second record.** `Sessions.upsertFromSummary` looks a transcript up by `engine_session_id` and creates a record with a fresh app id when none has it. So Y's transcript, once created, becomes a new row. E3's disk rule (`refoldFamily`) then sees two transcripts with one root uuid and draws Y as a fork of X.
- **The old row loses its holder.** `HolderRegistry.recompute` leaves a parked record out of the live set, so X's holder becomes `none`. Y's `background_job` holder is remembered by `IndexSessionSource` with no record to put it on, and is applied only when discovery creates Y's record.
- **Lane A drops the session.** `observe` in the driver drops a session whose hold has no foreign holder, and for a changed engine id drops it and creates a fresh one. `drop` ends every watch and closes the delivery lane, which makes submitted sends `unconfirmed`. The renderer turns a `null` lane A state into "May not have arrived" for every open strip entry (`follow` in `src/renderer/src/stores/lane-a.ts`).
- **The old row offers a resume.** With holder `none` the record reads as resumable, so a message sent there would start MAWS's own process on X while the background host runs Y: two processes carrying one conversation apart.
- **The pane says the session ended.** When X's holder goes, the host's follower of X supplies the exit the transcript lacks (`ChainFollower.supplyExit`), and the renderer closes the open turn and ends its agents.
- **Nothing reads the links.** `summarize` does not read `continued-in`; the chain follower lists it among record types that carry nothing; the registry reads `parkedJobId` only to leave the record out.

## Design

### 1. What says a session continued

The index decides "X continues in Y" from the engine's own files, which MAWS already reads. There are two facts. Either names the successor; §3 says when a named successor is followed ("When a fact is applied").

1. **X's `continued-in` row.** `summarize` reads it from the tail window into `TranscriptSummary.continuedIn`, with `continuedAt`, the seam's byte offset, and `continuedThenWrote`, whether a conversation row follows it. When the row is in the window, the window holds every byte past it, so that answer is exact. The row is on disk for good, so a MAWS that was not running at the move reads the same fact at its next scan. A row counts only when its `sessionId` is the file's own id and its `continuedInSessionId` is another id, so a row a future engine copies into another file names nothing. And the fact holds only while X has not diverged: a transcript someone resumed and wrote to after the move no longer says it continued, so a scan made long after does not join a conversation that has since gone its own way.

   A summary is two windows of a file, and what lies between them it cannot say. Wherever a decision needs more than the summary shows, the index asks the engine host for one of **two exact reads**, and never infers the answer from a window that does not hold it:
   - `fs.continuation {sessionId}`: the transcript's last qualifying `continued-in` row, wherever in the file it is: its successor and its seam, or none;
   - `fs.conversationPast {sessionId, offset}`: whether any row with a `uuid` begins at or after `offset`, and the size read to.

   A read that fails settles nothing: what it was asked for is left as it stands and asked again at the transcript's next summary.
2. **The parked registry record.** A live record with `parkedJobId: J` names its successor through `jobs/J/state.json`'s `sessionId`, or through a live record whose `jobId` is J. `HolderRegistry` reports it as `fs.continued {sessionId: X, successor: Y, jobId: J}`, and only while Y is held (§2). This is the fast path: it arrives with the holder change, in the order §2 fixes. Only ← parks a record. `/background` ends the terminal's process, so no record is ever parked (M0's answer 3); the registry recognises that exit as a handoff by X's last row and reports the same event for it (§2, "`/background` hands off by exiting").

The bridge's `moved` is **not** a trigger. It arrives up to five seconds after the move (at the bridge's next heartbeat, or at once on a `deliver`) and names the successor up to ten seconds after that (M0's answers 1 and 2), only from sminos 1.71.1 or later, it is not durable, and it is the transport's word and not the engine's. It has two other jobs (§5): it closes the old bridge to sends, and its keyed `moved` refusals say a send certainly did not enter.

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
- **The order this table met** (M0's answer 2, first observations at 5 ms in twenty ← runs): the job's state naming Y is first seen in the same poll as the parked record, or one poll before it, never after it (the order the two files reached disk inside one poll was not measured; their own stamps put the job's `createdAt` 1 to 11 ms before the record's `updatedAt`), so the registry's first read of the park finds the job naming Y. The worker's record is first seen 0.68 to 1.99 s after the park. The second row of the table (custody on Y) is the one every recorded ← passes through, for that long; the third was never seen, and stays for a job written late.
- **`/background` hands off by exiting** (M0's answer 3; Decision Log 10). Its terminal's process ends just after the row is written (X's record first seen gone 0.42 to 0.46 s after Enter in M0's four runs), taking its record, and no record is ever parked; the worker's record follows 224 to 337 ms later. Left at that, X would read held by nobody between the two. So the registry recognises the exit as a handoff. When a live, foreign, non-spare record of X goes, it reads X's transcript from its end, and if the transcript **ends with** a `continued-in` row naming Y, in force as §1 defines it (X's own id, another id, no row with a `uuid` after it), and `jobs/<Y's first eight characters>/state.json` names Y, the record's going is read as the park of the table above, with t the moment it went: Y gets the worker's holder when its record is live and custody otherwise, `fs.continued(X → Y)` is sent, and X's `none` follows, in the order below; past `PARK_RESOLVE_MS` with no worker Y's custody ends with `none`, as the table's last row has it. Anything else is an ordinary exit and X's holder becomes `none`. "Ends with" keeps a resumed X that wrote after its row out of it ("A superseded session that runs again", §3). The job's state is required because M0's `/background` runs had it on disk well before the record went; in all four of them X's record, read after the row was seen, still existed (M0's answer 3), so the rule takes no grace (M1, Decisions).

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
      engine_session_id TEXT NOT NULL,             -- the superseded id, X
      successor TEXT NOT NULL,                     -- Y
      app_id TEXT REFERENCES sessions(app_id) ON DELETE SET NULL,   -- null: its row was deleted (a tombstone)
      state TEXT NOT NULL,                         -- 'joined' | 'apart'
      seam_at INTEGER,                             -- X's seam, a byte offset; with no `continued-in` row in X, X's size when the edge was made
      clear_to INTEGER,                            -- the size up to which X is known to hold no conversation row past its seam; null while the seam is an estimate
      summary TEXT,                                -- X's last summary (JSON), null when the index never held one
      source TEXT NOT NULL,                        -- 'transcript' | 'registry'
      at TEXT NOT NULL,
      PRIMARY KEY (engine_session_id, successor)
    );

An entry is one **edge**, X → Y, not a mark on X. A `joined` entry is keyed to the row X is part of, and an id has at most one. An `apart` entry resolves nothing and joins nothing, and only keeps that one edge from being applied again. X may later continue into another session: that is another edge. An edge outlives its row: when the row is deleted the edge stays with no row, a **tombstone**, and goes only when X's own file is gone from disk.

**`continueSession(X, Y, source)`** is one transaction, idempotent, and gives the same final state whatever order the facts arrive in. Write R(X) for the row whose engine id is exactly X. Write T(Y) for the row Y resolves to: the row whose engine id is exactly Y, or failing that the row Y's `joined` entry is keyed to. T(Y) is what makes a chain independent of order: when Y was already joined to a later session's row, X joins that row, not a row at Y that no longer exists.

Four guards come first:

- **An entry for this edge already exists** (`joined` or `apart`): nothing. The fact is already applied, or this edge was refused for good. The refusal is the edge's, never X's: after X → Y is set apart, a fact X → Z is a new edge and is applied like any other.
- **X is joined to another successor**: X must have diverged from the old edge to have continued again. The divergence check is made at once ("A superseded session that runs again"); it sets the old edge apart, and the new one is then applied.
- **A row MAWS itself holds is never re-pointed.** If R(X)'s holder is `self`, nothing happens and nothing is recorded; the fact stays in the row's stored summary and is met again at the next start. MAWS's own process is the session's live source, and re-pointing under it would aim its record at another process.
- **X equal to Y** is nothing.

**No row that was ever announced is deleted.** What a person does to a session is not all in the index: hiding a row is kept in the window's layout by app id (`src/renderer/src/stores/hidden.ts`), and nothing in SQLite can show that a row is safe to remove. So a continuation never merges two rows that both exist. It only decides where a transcript lands **before** a second row is made:

| R(X), when the fact is applied | T(Y) | What happens |
|---|---|---|
| a row | none | R(X) is re-pointed to Y; the edge is recorded `joined` against it. When Y's summary comes, it lands on this row. |
| none | a row | The edge is recorded `joined` against T(Y), so X never becomes a row. |
| a row | another row | Nothing is joined and nothing is recorded: both rows stay, drawn as today (E3's fork). Logged once per pair per run. |
| none | none | Nothing. |

What either row holds does not enter into it. The third line, written out for the four cases a reader would ask about:

| X's row | Y's row | Result |
|---|---|---|
| untouched | untouched | two rows |
| carries the owner's state | untouched | two rows |
| untouched | carries the owner's state | two rows |
| carries the owner's state | carries the owner's state | two rows |

Two rows that both exist before the fact is known are, in practice, a move made under an older build: they were drawn as two then and stay two. Otherwise the second row is never made, because the source looks before it makes one ("When a fact is applied"): a new transcript is checked for a predecessor before its row is published, a fact is followed forward through the files on disk, and a transcript that a waiting fact names as its successor makes no row while the fact waits.

A second move (Y continues in Z) re-points the same row again. `continuedFrom` is the ids of the row's `joined` entries, ordered so that an id comes before its successor where both are among them, and otherwise by when the entry was made.

**The re-point itself** writes `engine_session_id = Y` and, in the same transaction, the successor's holder ("When a fact is applied"). The row keeps its transcript facts (path, size, mtime, summary, titles, last line), which are X's. This is phase 1.

**Phase 1: from the continuation until Y's transcript exists.**

- The record names Y. Lane A, the task board and the holder all follow Y at once.
- The described transcript is still X. The pair the index hands the engine host (`onBinding`, and `bindings()` for `fs.scan`'s `known`) names the **described** transcript's id, with the record's engine id beside it as `runsAs` when the two differ (§4 uses it). So the host keeps following X, which holds the whole conversation so far, and never follows a file that does not exist.
- A summary of X still updates the row (its `cost-state` when the terminal exits).
- **A fork or a side thread made now copies the described transcript.** `forkIntent` (`src/services/sessions/record-actions.ts`) and the side thread's launch (`src/services/sessions/service.ts`) take their source's engine session from the record, and the launch resumes it with `fork: true`; Y has no transcript to copy. Both name the described transcript's session instead.

**Phase 2: Y's first summary arrives.**

- `upsertFromSummary(Y)` finds the row by engine id and writes Y's facts, once Y's summary holds a conversation row (a file created empty, or bookkeeping alone, is ignored: the row keeps describing X, so the withdrawal still undoes it, and Y's next summary is read again), and X's last summary is kept in X's entry. The described transcript is now Y, and the binding moves to Y with no `runsAs`. `FsStateService.bind` already stops the followers of the old pair and follows the new transcript.
- From then on a summary of X is read for one thing only, whether X has diverged ("A superseded session that runs again"). If it has not, the summary is **ignored**: `upsertFromSummary` answers that it was, and its caller does nothing more with it. Today `IndexSessionSource.discovered` queues the search text job, keyed by app id, before it reads the answer; an ignored summary of X would replace Y's queued job with X's and leave the continuation unsearchable.

**The first prompt and the titles are carried across, not overwritten**, on a row that has a `joined` entry: its first prompt is kept (continuing does not change how a conversation began, and Y's head window may hold only bookkeeping); an engine title (`custom_title`, `ai_title`) that Y's summary does not carry keeps the stored one. The cost is that a custom title cleared in the successor does not clear in MAWS. M0 found that the fork restates X's `custom-title` as Y's first row, so for a custom title the carry changes nothing; whether it restates an `ai-title` was not seen (no run's X had one; the engine's code re-appends both alike), so the carry stays for the engine title.

**The family.** E3's disk rule groups rows by `root_uuid` and takes the earliest-born (`transcript_birthtime_ms`) as the original (`refoldFamily`). Y's file is born after the move, later than any fork made of X before it, so writing Y's birth time on the row would make a real earlier fork the family's original and draw the continued session as its fork. On a row with a `joined` entry these two columns belong to the conversation, not to the current file: `root_uuid` keeps a known value (a later summary fills it only when it is null), and `transcript_birthtime_ms` keeps the earliest the chain has shown, X's own when X's summary is what brings the edge to a row that already describes Y.

**The check.** Wherever a continuation would put X and Y on one row and both transcripts' root uuids are known and differ, Y does not repeat X's history. Then the two are kept apart, which is `/clear`'s outcome: the row that names Y keeps its app id and holds Y's facts, X's summary is upserted as a row of its own, and the edge is `apart`. The check is weaker than it looks, and is stated for what it is: `rootUuid` was read from the head window only, and was null for a transcript whose first 64 KiB are bookkeeping, which a fork's opening `file-history-snapshot` rows make it in a long session (M1 now reads it past the head, "The root is read past the head" below, though a root row whose `uuid` lies past the first 64 KiB of its own line stays unknown): Y's head holds every snapshot row of X, and after thirty turns that each wrote a file its root row began past 64 KiB (M0's answer 7). With either root unknown the continuation stands. The engine's own fact (`--fork-session --resume`) is the reason to trust it; the check guards a future engine that continues without copying.

**When a fact is applied.** A record must never name a successor that nothing runs and nothing wrote: it would offer a resume of a session id the engine cannot find. And a record whose old session is still held must never be re-pointed to a successor the registry has not yet spoken of: for a moment it would name Y with no holder, and lane A would drop a live session. The store does not know the registry, so `IndexSessionSource`, which remembers each id's holder, decides. Both triggers pass through the same rule.

A fact "X continues in Y" is applied when either holds:

- **(a)** the registry holds Y: a holder is remembered for Y (custody counts); or
- **(b)** Y has a transcript (T(Y) is a row, a summary of Y is in hand, or an exact read found its file), the registry has spoken since the engine host last started (the source's `folded`), and no holder is remembered for X.

Otherwise the fact **waits** in memory. (b)'s last clause is what tells "Y not checked yet" from "Y checked and not running": while X is still held the registry has not read the move, and its next read either reports Y held, which is (a), or ends X's holder, after which the absence of a holder for Y is its answer.

- A waiting fact is tried again when a holder is first remembered for Y, when a summary of Y arrives, when X's holder ends, and when the registry is folded at a sync.
- **A new transcript looks for its predecessor before its row is published.** Y's first summary can reach the index before X's: the watcher debounces each path on its own and the host summarises each path in its own turn. And nothing in Y's summary can be trusted to mark it a successor: `sessionKind` is null for an interactive session and also for a background one whose head is bookkeeping. So before a row is made for any transcript N, the source looks for a predecessor among the rows that could be one: those with N's root uuid, and those the registry's pairs name. For each it asks `fs.continuation`, and follows the answer forward from file to file while each names a next. If that reaches N, the edges it passed are facts, applied by the rule above, and N's summary lands on the predecessor's row. If not, N's row is made.
- **A fact is followed forward on disk.** When a fact names a successor Y that has no row, the source asks `fs.continuation` for Y, and for what Y names, until a row or the end. A successor's file found this way is a transcript for (b). So a chain's edges are all known when its first summary is read, whichever that is, and a rebuilt index ends with one row in every order the files are read in.
- **A successor's summary waits with its fact.** A summary of a transcript that a waiting fact names as its successor is not applied, so no row is made for it; it is kept with the fact and lands on X's row when the fact is applied. It is kept for at most `SUCCESSOR_HOLD_MS` (10 s) past the later of its arrival and the registry's fold. After that it is applied as any summary is, a row is made, and the two stay two.
- **An edge from the registry passes the divergence check too.** A terminal left parked reports its pair for as long as it lives, also after its old session was resumed elsewhere and went its own way. Before X → Y from the registry is accepted, X's evidence is read: the stored summary where it shows the `continued-in` row, else `fs.continuation` and `fs.conversationPast`. If X has diverged, the edge is recorded `apart` and nothing is re-pointed. With no `continued-in` row in X yet (the registry is faster than the row), the seam stored is an estimate, X's indexed size, and an estimate is no evidence: X's last turn can still be landing past it, so nothing is known clear (`clear_to` is null) and divergence is read only from the row the exact read finds, or from `clear_to` once that row has set it; with neither, nothing is decided and X's next summary asks again. When X's last row names another successor Z with nothing written after it, the registry's X → Y is older than X's file and is refused, nothing recorded; when X wrote past Z's row, X → Y falls back as with no row. Events about X and Y that arrive while the reads are out are applied after the decision, in their order, so X's `none` never lands on a row the decision is about to re-point.
- A scan does not summarise an unchanged transcript again, so at each start the waiting facts are read back from the index: every row whose stored summary carries a continuation with nothing written after it and no entry for that edge.
- `fs.continued` passes (a) by construction (§2's order), and is applied through the same rule, never apart from it.
- **The root is read past the head.** The predecessor check, the family and "The check" above all lean on `rootUuid`, which today is null when the first 64 KiB of a file are bookkeeping, as a fork's can be. Discovery already reads past the head window for a transcript's launch folder; the root is found in the same pass.

**The id and its holder are written together.** The re-point and the holder of the row's new engine id, as the registry last reported it or `none`, are one index transaction, and the index announces a record once per transaction. So nothing that observes records ever sees the successor's id with the old session's holder, or with `none` while the registry holds it. Today a remembered holder is applied only when discovery creates a row.

**A phase-1 continuation whose successor stops being held is undone.** When the holder of a row's engine id ends (by an event, or by the fold of the registry at a sync) while the row still describes another transcript, `withdrawContinuation` names the described transcript's session again, deletes that entry, and puts that session's remembered holder on the row; the fact goes back to waiting. The row is then the old session's, resumable as it was before the move, which is all that exists.

**A superseded session that runs again is its own session again.** After the move the old transcript is still on disk, and `claude --resume X` in another terminal starts a process on it, which then diverges from Y. Unless MAWS sees that, X's later turns are ignored as a superseded transcript's, and deleting the continued session trashes them. Two kinds of evidence show it, and either is enough:

- **A live process.** A holder event that names a `joined` superseded id with a pid.
- **The file, with nothing running.** X was resumed while MAWS was closed, wrote a turn, and exited. Every summary of a `joined` X is checked before it is ignored, and so is one of a tombstoned X. Nothing was appended when the summary's size is not past the edge's `clear_to`. Otherwise, where the summary shows the `continued-in` row at the edge's seam, its `continuedThenWrote` is the answer; where it does not (a large row was appended and pushed the marker out of the tail), `fs.conversationPast` is asked from `clear_to`. A `no` moves `clear_to` up to the size read. **A negative covers whole lines only**: a row being appended when the file is read is a torn line, which may yet be a conversation row whose `uuid` is not written, and `clear_to` never moves past its start. So a summary whose window ends in an incomplete line past the `continued-in` row carries no continuation fact (all three fields absent) and the exact read is asked; and `fs.conversationPast`'s `size` is the end of the last whole line it read, on both answers. The summary's leaf is never the evidence: with no whole conversation row in the tail window, `summarize` takes the leaf from the head, and a divergent turn of one large row would leave it unchanged. A superseded transcript is not among the pairs the index gives `fs.scan` as known, so the host summarises it at every start and this check always runs.

What follows is the same for both. The edge becomes `apart`, and it stays apart whatever the registry says afterwards: a terminal still parked on the old job reports the pair again, and the guard on the edge refuses it. If the row still describes X (phase 1), the row names X again and takes the summary. Otherwise X becomes a row of its own, from the summary at hand or the one kept in the entry, which E3 draws as a fork of the continued one.

**A split takes only the id that split.** In a chain X → Y → Z on one row, a resume of Y sets Y → Z apart and gives Y a row of its own. X's entry stays where it is, joined to the row that now names Z: Z's transcript holds X's history, copied through Y. So after the split every id belongs to exactly one row. Z's row resolves X and Z, and its `continuedFrom` is `[X]`. Y's row resolves Y and has no `continuedFrom`.

A holder event that names a superseded id with `none`, or with custody, touches no row (`setHolder` matches the exact id).

**A later `/clear` takes the old ids with the history.** After X continues in Y, MAWS may resume Y itself, and a `/clear` there re-binds the app session to a new id N: `bindRow` keeps the app id for N and makes Y's transcript a history row of its own. X belongs with Y. In the same transaction `bindRow` moves the row's continuation entries to that history row, or deletes them when no history row is made. So `getByEngineId(X)` answers the history row, and its `continuedFrom` names X.

**Deleting a continued session trashes its current transcript and nothing older.** `deleteRecord` trashes the files of the row's engine session, as it does today. Each superseded transcript stays on disk, and its edge stays as a tombstone, so it makes no row: the deleted session does not come back. If a tombstoned transcript later diverges, it shows as a row of its own, which is right: it is someone's new work, and it was never the deleted session's to take. This is why a divergence nobody has yet seen can never be lost to a delete: an old session resumed while MAWS was closed, and the continued one deleted before the next scan read it, keeps its file. The old files go when the engine's own retention removes them, and a tombstone goes with its file.

**Lookups by engine id resolve superseded ids.** `Sessions.getByEngineId(X)` answers the row whose engine id is X, and failing that the row X's `joined` entry is keyed to. Its callers (the sheet's `sessionOf` and `bindings.of`, the channel journal, the task board's `byEngineId`, `yield`) then keep an open question or a task that names X on the same session. The store's own writes (`upsertFromSummary`, `setHolder`, `markTranscriptRemoved`) match the exact id or the described transcript, never through this.

**What reads by engine id and must read the described transcript or the chain:**

- the search index's joins (`src/services/index/session-search.ts`: `st.session_id = s.engine_session_id`) read the described transcript's id, so a row in phase 1 does not read as un-indexed;
- `currentTranscriptOf` (`src/services/spine-root.ts`) and the driver's `transcript` dependency answer the described transcript's path while the record's own does not exist;
- the owner's stored folds (`src/services/owner/folds.ts`) read the current id's file, then each earlier one's.

**Guards.** A destructive action asks the registry afresh (`holderAuthority` in `src/services/sessions/holders.ts`, which calls `fs.holders`), and must ask about everything it will act on:

- Delete and archive ask about the row's engine session, as today. Neither acts on an older transcript (deletion trashes only the current one), so neither needs to ask about one.
- A session in custody is held: delete and archive refuse it as they refuse any foreign holder.
- Take over (`releaseHolder` in `src/services/sessions/take-over.ts`) refuses a holder with no pid, with the existing reason `changed` and the words "The session is moving to the background; try again in a moment." It treats a missing registry row as "released" only when the fresh read holds no custody row either. Once the worker's record is live, Take over stops the job by its id as today; the holder's end then undoes a phase-1 continuation, so the resume that follows names X, and that resume must read the record after the holder ended.

**One rescan.** A build before this one stored X's summary without `continuedIn`, and a scan skips a transcript whose size and mtime the index holds. So once per index, keyed in `index_meta` as `rescanFolderlessOnce` is, every engine row's stored mtime is set to -1, and the next scan summarises each transcript again (one head-and-tail read per transcript, once; migration 4 did the same). A move made under the older build whose successor already has a row stays two rows, as it has been drawn since; one whose successor has no row yet is followed. The rescan also fills the waiting facts.

**X1 gains `continuedFrom?: SessionId[]`**: the record's superseded ids, oldest first, absent when there are none, `joined` entries only. It is what the driver reads to tell a continuation from a new conversation (§5), what the window reads for the keys that would go stale (§6), and what another machine's endpoint reads (§7). A change of it goes out under the cause `facts`: `SESSION_CHANGE_CAUSES` is a closed enum on the wire, so a new cause would be a wire major.

### 4. The transcript across the seam

Y is read alone, from its start, once it exists. Event ids come from record uuids (`uuid`, `uuid#n` in `src/engine-host/fs/backfill.ts`), Y repeats X's uuids, and the renderer skips an event whose id it has seen (`applyEvents` in `src/renderer/src/transcript/model/reduce.ts`). So the repeated history is dropped as seen and only the continuation is added: no reset, no second copy, and the reader's place holds. `lastSeen.messageUuid` stays valid for the same reason. Two events are keyed by the engine session id and not by a uuid: `session:<id>:started`, which Y's backfill gives anew and which only sets the working directory, and `session:<id>:exited`, below.

*Weighed and lost: reading Y appended to X.* It would need a chain follower across two files, tail-first across the seam, and rewinds that cut into the copied prefix. It buys nothing, since Y holds the whole chain.

**A handoff is not an end.** A follower supplies `process.exited` at the transcript's leaf when no live process holds its session (`ChainFollower.supplyExit`, asked through its `holders` option, and again at `refold` when the registry says the holder went). At the move X's holder goes, so today the pane closes the open turn and ends its agents, though the conversation is running. The follower of a transcript must count the conversation as running while its successor is:

- **from the registry itself**: while a parked record's pair X → Y is held (§2), or X is in custody, X counts as run. The host refolds X's follower the moment X's holder goes, before the index has heard anything, so this cannot wait for the binding;
- **from the binding**: a follower bound with `runsAs: Y` asks about Y's processes as well as its own. This covers a fresh backfill in phase 1 when the parked terminal has since exited and only the worker remains, and the registry's change of Y's holder reaches that follower as its own session's does;
- **from its own transcript**: the registry's X → `none` can reach the host with no parked pair behind it (the terminal exited at once) and before the index has sent any binding. The follower has then read X to its end. Before it supplies an exit it looks at what it read: if the transcript's last word is a `continued-in` row naming Y, in force as §1 defines it, it asks the registry about Y, custody included, and supplies no exit while Y is run. It remembers Y, and a later end of Y's holder reaches it as the binding's `runsAs` would.

When Y's holder ends in phase 1 the continuation is undone (§3), the binding loses `runsAs`, and the follower supplies the exit then, once.

**The chain reaches the host at a cold start too.** At a start the index binds through `fs.scan`'s `known` list and not through `fs.bind`. Whatever a binding carries beyond the pair (`runsAs`, and `earlier` below) is carried by a `known` entry too, so a host that starts with an unchanged index holds the same as one that heard the bind.

Two things M0 decided here:

- **Sidecars.** A session's subagent transcripts, tool-result spills and workflow files live under `<projectDir>/<session id>/`. The fork's directory holds none of X's finished sidecars (M0's answer 6: a finished agent's transcript and meta, a spilled tool result and `custom-title.json` stay in X's directory alone), so once the binding moves to Y the agent listing and drill-ins into rows from before the move would find nothing. A binding therefore gains an optional `earlier` (the chain's superseded ids), and the host's sidecar readers look in the bound id's directory and then in each earlier one's, newest first. One case is neither: an agent running at the move is resumed by the worker under its own id, and Y's `subagents/` holds a copy of its meta and a symbolic link to X's agent file, through which the agent's later rows are written into X's directory. The listing's walk finds the link and `stat` follows it; a watcher of Y's directory sees no change when the agent writes, since the write lands in X's, so the agent's progress reaches M3's readers through X's directory, which `earlier` names. Workflow files were not recorded; they live under the same directory and `earlier` covers them alike.
- **Rows after `continued-in`.** No run wrote a row with a `uuid` to X after its `continued-in` row, judged at a stated point of completion (M0's answer 4): a running tool, or a request still waiting on the model, delays the move until the tool or the reply has finished; a reply already streaming does not delay it, and X keeps no part of that reply, which the worker resumes in Y. One row of a delayed move is X's alone, before the seam: the `stop_hook_summary` of a reply the move waited for, which the copy leaves out (the next row's `parentUuid` skips it). It draws nothing (`backfill.ts` maps `stop_hook_summary` to no event), so nothing is lost from view at phase 2. That turn, though, gets no `turn_duration` in either transcript: it reads as running until the next prompt opens a turn, which is M3's to weigh against "A turn open at the move stays open".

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

**Keys neither repeat nor go backwards across the move.** A key is `{writer, seq}`; the writer is the machine's (`maws/<machine>`), and seqs count per engine session (`fileSeqStore`). Two things follow.

- A successor counted from 1 would hand out keys the old session already used, and the strip, which finds a send's delivery by its key alone, could not tell a carried send from an older entry it still holds. So the successor's counter starts past the old session's last allocated seq. Its bridge holds no mark, so any starting number is accepted. No key is ever reused within an app session.
- A bridge drops a key at or below the last it took from that writer (`deliveries.ts`'s header; the fake bridge does the same), so the successor must be **posted** keys in rising order. A send's key is allocated when the send is taken, not when it is posted, so a message typed during the move would be numbered before an older send whose fate comes later, and the older send, posted first under a later number, would make the typed one a dropped repeat. So **at the re-point, before any new send is taken, the successor's seqs are reserved for every unsettled send of the old lane, in arrival order, held ones included.** A send carried later is posted under the key reserved for it. A reserved key whose send turns out to have entered on the old bridge, or is left `unconfirmed`, is burned: never posted, never given to another send. A gap is harmless to the bridge.

**The state reported during the move is never `null`, and says it is a move.** `stateOf` answers `null` today whenever it has no `/status`, and the renderer reads `null` as "the session left lane A" and marks open strip entries "May not have arrived". From the re-point until the successor's bridge is live, the driver reports a state with `bridge: 'starting'`, `moving: true`, the reason `MOVING_REASON`, no ops and no controls, and both lanes' deliveries. `moving` is a new optional field of `LaneAState`. It is needed because the window gives a held session a composer only while its bridge is `live` (`portFor` in `src/renderer/src/session/controls/controls-for.ts`) and otherwise draws the holder's read-only notice: without it the composer would be replaced by that notice for the seconds of every move. While `moving` is set, `laneA.send` takes words into the successor's lane; every other op is refused with `MOVING_REASON`.

If the successor's bridge is not live `MOVE_WINDOW_MS` after the re-point, `moving` is dropped and the session reads as any session whose bridge is missing or starting does today; sends still waiting are refused `no-bridge`. During the window a missing bridge is not read as the holder's process having gone, and a holder in custody is never read so.

**What becomes of the old lane's sends: places.** Every send of the old lane that has not settled keeps its **place**, in the order the sends arrived, at the head of the successor's lane. A send made after the re-point takes the next place behind them. The successor's lane posts one send at a time, in place order, and never posts past a place whose fate on the old bridge is still unknown. So a send queued behind another never enters before it, and a message typed during the move never overtakes either.

A place is in one of three conditions:

- **carried**: the send certainly did not enter on the old bridge. It is a send of the successor's lane under the key reserved for its place: the same text, the same `laneA.send` waiter if one is still open. Its old entry stays, settled `refused` with `code: 'moved'` and `resentAs: <the new key>`. It is never posted again under its old key: that key has its fate, refused, and one key has one fate.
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
- **The sheet's panel opens the sheet an item came from.** Once X resolves to the continued session (§3), two sheet records, X's and Y's, can belong to one app session. The attention list already combines every record's questions (`feedSheetItems` in `src/services/sheet/attention.ts`), but the panel shows one sheet per app session, the first summary it finds (`localSheet` in `src/renderer/src/stores/sheet.ts`), so a question on the other would be listed and unreachable. Each line that opens the sheet (a waiting line, a Needs you row, a call's row) opens the sheet its own item names, which the item's id carries. Opened with no item, the panel shows the sheet of the record's current engine session, and failing that the newest chain id's that has one. M0's answer 14 is the case: a question open at the move stays on X's sheet record and Y gets a record of its own holding none, after ← and after `/background` alike. An answer given on X's record after ← is applied there but not taken, still pending through the one successor turn recorded; after `/background` it is queued and applied by no process, since X's has exited. Where it is delivered is sminos's (§9), and the panel keeps both records reachable.
- **Keys that would go stale**, read from `continuedFrom`:
  - a durable scheduled job is this session's own when its `createdBySessionId` is any id of the chain (`scheduledRows` in `src/renderer/src/tools/agents/model/scheduled.ts`);
  - the usage account pin is looked up by the current id, then each earlier one, newest first (`src/renderer/src/stores/usage.ts`);
  - a drill-in left on screen across the move names the conversation it was drawn from (`childConversation` in `Transcript.tsx`), and the files service admits a link only from the conversation the session is bound to now (`src/services/files/named.ts`). It admits any id of the session's chain, and reads a subagent's rows as that conversation's own under whichever chain id M0 finds them carrying;
  - the task list a session with no live status reads is the engine session's (`task-list.ts`). M0 found the worker uses its own list, `tasks/Y/`, written at the move with a copy of X's tasks (answer 11), so the current engine session's list is the whole list and nothing here changes.

The glyph, the three strings and the absence of a mark are the owner's rulings (Decision Log 4).

### 7. Other machines

This document does not change what a person on another machine sees. Their view of the session is served by sminos through the owning machine's endpoint, not by MAWS's driver. sminos keys a lane A member by its engine session id, and after the move it says X is gone and sends a member for Y. The viewer's address for a session is the listing's id (`addressOf(row.machine, row.session)` in `src/renderer/src/stores/sessions.ts`). So on a viewer **the old row is withdrawn and a row for the successor appears**, and everything the viewer does works on the new row. That is today's behaviour, and it is this document's acceptance for another machine (A10): nothing here may break it.

Keeping the row on a viewer is its own ticket (Decision Log 8). It needs a design of the viewer's identity for a session, which this document does not make. What is known is written here as that work's input:

1. **The viewer signs the session id.** Every lane A act is sealed with the listing's id as `session`, `context.session` and `args.session`, and with the launch (`act` in `src/main/lane-a/remote.ts`). The endpoint reads those signed fields, requires them to agree, looks the member up by them and checks its launch (`draw` in `src/endpoint/rl10/link.ts`). An endpoint that kept a listing under X while sminos serves Y could not deliver a viewer's act, and it must not rewrite what a device signed. An act sealed before a move must never reach the successor.
2. **The listing is one signed record at the hub**, read by every viewer, older builds included. sminos's `member` frame carries no earlier id.
3. **The chain is known to the owning machine's spine.** `SessionRecord.continuedFrom` (this document's) is in `session.list`, which the endpoint already reads.
4. **A pair set must reach the renderer, not only main.** The address a listing is filed under is made in the window (`applyRows` in `src/renderer/src/stores/sessions.ts`). Anything the endpoint tells a device about which session continues which has to cross from main's link to that store.
5. **The withdrawal can arrive before the pair.** The hub's withdrawal of X's listing and the owning machine's word that Y continues X travel by different paths. A viewer can lose the row, and the tab on it, before it could know to keep it.
6. **The old address can be taken again.** After X continues in Y, X can be resumed on its own (§3) and is then listed under its own id. A viewer that kept the continued session under X's address would have two sessions for one address.
7. **Policy is signed against the listing's id.** A session's access and shares are signed for the id it is listed under, so an identity that outlives a listing has to say which id its policy stands for.

Items 4 to 7 are findings of the second review of this document's earlier §7, which had the endpoint send a capable viewer the pairs and the viewer keep the address; they are recorded as found and are that ticket's to verify in the code.

### 8. When a fact or a build is missing

| What is missing | What the person gets |
|---|---|
| The engine host is an older build (no `continuedIn`, no `fs.continued`) | Today's behaviour, except that with sminos 1.71.1 the old row says where the session went and refuses sends up front (§5). |
| sminos older than 1.71.1 | The row follows from the engine's facts. A send the old bridge took at the move ends `unconfirmed`, or refused in that bridge's own words, with Send again, which reaches the successor. |
| MAWS was not running at the move | The next scan reads `continued-in` and continues the session when the successor has a transcript or is running. Otherwise the session stays the old one, which is all that exists. |
| The successor stops before anyone prompts it | The continuation is undone (§3): the row is the old session again. If the job later runs again, the waiting fact joins it then. |
| The old session was resumed and written to while MAWS was closed | At the next start it is found to have diverged: it is a session of its own again, with its new turns. Deleting the continued session meanwhile, even before that start, leaves its file alone (§3). |
| An exact read of a transcript fails | Nothing is decided from it. The transcript stays as it was and the read is asked again at its next summary. |
| A job file appears long after the park, with no worker | Nothing: no holder, no event (§2). A worker's record, when one is live, continues the session. |
| The old session is resumed in a terminal after the move | It is a session of its own again, drawn as a fork of the continued one (§3). |
| Both rows existed before the fact was known (a move made under an older build) | Two rows, as before, whatever either holds. |
| The engine writes no `continued-in` row for some kind of move, and the successor's transcript is discovered before the registry reports the pair | Two rows: nothing named the successor when its row was made. M0 found no such move on 2.1.333: ← and `/background` both write the row (answers 1 and 3). |
| The successor's summary is held past `SUCCESSOR_HOLD_MS` because the old session still reads as held | Two rows. |
| An older build opens the index after a continuation | It ignores the table and `continuedFrom`; it sees X's transcript as a session of its own again. |

### 9. What this design leaves out

- A `/clear` typed in a terminal session stays a new row. It starts a new conversation, and nothing on disk says the new transcript continues the old.
- Where the answer to a question asked through the sheet before the move is delivered is sminos's thread's to decide; MAWS keeps the question on the session's list and reachable (§3, §6). On sminos 1.71.1 the answer stayed on the old record through the successor turn M0 recorded: pending and untaken after ←, queued and unapplied after `/background` (M0's answer 14).
- A request the old bridge had raised and not settled is dropped with the old fold. The successor raises its own.
- Uploads made before the move stay under the old id's upload root and are swept after a day, as today.
- Sessions MAWS runs itself are not moved by ← (there is no terminal), and a row MAWS holds is never re-pointed (§3).
- What a person on another machine sees (§7).

## Acceptance

Each item is behaviour someone can check. M5, the last milestone, runs all of them as written. A11 has two halves: the fixtures' own assertions from M0 on, and the real parser on the same fixtures from M1 on.

- **A1. One row.** In `e2e:lane-a`'s move case, after the staged move the sidebar lists one row for the conversation, with the app id it had before, nested under nothing, and the pane that was open on it is still open. No row with the successor's id as a separate session exists in `session.list`. With a real fork of the old session made before the move, the continued row is still the family's original and that fork is still drawn under it.
- **A2. The transcript carries on.** A turn open at the move stays open and a running agent stays running: no "ended" is drawn at the seam. After the successor's transcript is written with a new prompt and its reply, both appear after the last row from before the move. No row is drawn twice, and the transcript was not reloaded (the first row's element is the same node).
- **A3. Sends reach the successor.** A message typed in the composer after the move arrives at the successor's fake bridge as one `deliver`; the old bridge receives nothing after the re-point.
- **A4. A send in flight is sent again, once, in order.** A message the old bridge had taken before the move, which it then settles `refused` with code `moved`, arrives at the successor's bridge exactly once under a new key, ahead of a message queued behind it and of one typed during the move; the three keys rise in that order and all three enter. Its strip entry reads the carried line and leaves when the words enter. It never reads "May not have arrived", the composer's draft is never restored for it, and the composer stays on screen through the move. A message whose first post was lost and whose retry is answered `moved` is not sent again by itself: it reads "May not have arrived" with Send again.
- **A5. Restart and rebuild.** After quitting and relaunching MAWS on the same profile there is still one row, naming the successor, and a drill-in into an agent from before the move still opens. A move made while MAWS was closed is one row at the next start, whichever of the two transcripts the scan reads first. With the index file deleted and the transcripts on disk, the scan makes one row, whichever transcript it reads first, for a chain of three as for a pair.
- **A6. The old transcript makes no row and disturbs nothing.** Appending a `cost-state` row to the old transcript after phase 2 changes nothing in `session.list`, and a search for a word of the continuation still finds the session afterwards.
- **A7. Never idle in between, never a dead successor.** From the parked record's appearance (for `/background`, the terminal's record going) to the worker's registration the record's holder is never `none`, and the composer never offers a resume. No record the index announces names the successor with the old session's holder, or with `none` while the registry holds it. A record never names a successor that has no transcript and no holder. (Unit: the registry's table; the source's rule, with every order of one move's events.)
- **A8. The old bridge cannot be driven.** With a bridge that says `moved` and no continuation fact, the pane shows the holder's notice with the moved reason under it in place of the composer, and `laneA.send` answers `refused` with code `moved` and no key. (Unit and `e2e:lane-a`.)
- **A9. What named the old id still finds the session, and only it.** `getByEngineId(X)` answers the continued record; a board task recorded under X stays on the session's list. With one question open on X's sheet and one on Y's, both are listed and each opens its own sheet. After the session is resumed in MAWS and cleared (`/clear`), X resolves to the history row that holds Y, and no longer to the app session that went on. A `/clear` in a session with no continuation behaves exactly as before (`bindRow`'s existing tests unchanged and green).
- **A10. Another machine's viewer sees what it sees today.** On a viewer the old row is withdrawn and a row for the successor appears, and a message sent from that row reaches the successor. The `e2e:remote` group passes on the branch's head with no case of it changed.
- **A11. The recorded move is what the code reads.** From M0: `pnpm test:probes` passes with the bg-move fixtures, whose own test holds that X's tail has one `continued-in` row naming Y and that every uuid of X is in Y, in order, with equal `parentUuid` and `timestamp`. From M1: the unit suite runs `summarize` on the same fixture file and gets `continuedIn: Y`.
- **A12. Nothing destructive acts on a session in custody, and a delete takes only the current transcript.** Take over, delete and archive are refused while the holder has no pid, and Take over signals no process then. Deleting a continued session trashes its current transcript's files and no older one's; the older transcripts stay on disk and make no row at the next scan, and the deleted session does not come back.
- **A13. A fork before the successor's first prompt has the conversation.** A fork, and a side thread, made of a session in phase 1 launch from the described transcript and hold its history.
- **A14. An old session that was resumed is found again.** With a continued session in the index and nothing running, a turn appended to the old transcript as a resume would write it makes the old session a row of its own at the next start, holding that turn, also when the turn is one row larger than the summary's tail window, and also when the continued session was deleted before that start. After such a resume, a second move of the old session (X → Z) continues X's own row into Z and leaves Y's row as it is. A resume of the middle session of a chain leaves every id and its file with exactly one row.
- **A15. No row a person has seen is ever removed by a continuation.** Two rows that both existed before the continuation was known stay two rows, whatever either holds, and a row hidden in the sidebar stays hidden.

## Execution

**Verification** (Decision Log 1). This document got one independent spec review, and, having more than one milestone, an adversarial buildability review of this section by the `doperpowers:adversarial-reviewer` agent, each in two rounds; Decision Log 5 and 7 say what they changed. The branch is reviewed at its end by doperpowers:review-code at the xhigh rung, the multi-lens panel with one binding verifier.

**Constraints that bind every milestone.**

- **D-1.** The engine is never patched. Every claim about what it writes rests on a fixture under `spikes/protocol-probe/fixtures/` or on a new probe, never on this document alone. A milestone that needs an engine fact M0 did not record runs a probe and commits its fixture first.
- **The contracts.** X1 and X2 change only additively. A new optional property and a new event are additive; a new member of a closed enum (`LaneADelivery.state`, `LaneAState.bridge`, `SESSION_CHANGE_CAUSES`, a take-over refusal's `reason`) is a wire major and is not made. Every shape this document adds to the wire is declared in M1, with one `WIRE_MINOR` bump and the regenerated manifest and fingerprint (`pnpm wire:manifest`): the manifest's gate wants a shape and its increment together, and one bump keeps the branch one minor past master, as `docs/doperpowers/plans/2026-11-23-tool-choice.md` did. The number is one past master's when the branch lands; if master took a minor meanwhile, the merge takes the next. A later milestone that finds it needs another shape adds it with a bump of its own and says so in Interfaces. A branch whose wire is a minor past its merge base's gets the cross-build e2e group added to its gate run by the gate plan. RL2 (`RL2_PROTOCOL`, the endpoint's and the device's capabilities) is not touched.
- **The index.** A new table goes through `ADDED_TABLES` and a new column through `ADDED_COLUMNS`, with no `user_version` change (X15 allocates migration numbers; none is taken here).
- **The repository is public.** No path that names a person's account, no machine name, no email and no session text is committed. Fixtures are recorded with a scripted model stub under a scratch home, and every absolute path in them is rewritten to a neutral root before they are committed. The rig is `spikes/protocol-probe/bg-move/`; no run's output is committed there.
- **The tokens guard.** A bare `#940` in a renderer source file reads to the guard as a hex colour. Code comments say "board 940".
- **Copy.** New words follow `docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "The pattern". The three strings are the owner's, as Interfaces writes them.
- **Light theme, tokens only**, for anything drawn.
- **Gates.** Each milestone ends green on class 1a: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` (the ci-kit pool serves it again; the `--class1a linux` override this line once carried is no longer needed). A milestone that touches the renderer adds `,e2e:desk-web`. Electron e2e groups run on the Mac lane only, never on a development laptop (on the development MacBook `e2e/support/processes.ts`'s `ps` fails with ENOBUFS): they are queued through the dispatching session, which relays the full sha and the groups to the Mac lane's queue and returns the result. A touched unit file that is on the macOS-guarded list of `docs/doperpowers/plans/2026-10-14-gate-offload.md` adds `unit:darwin` to that run.
- **A failing check** is weighed against the base: one master already shows is not this work's to fix and is logged, not chased.

## Plan of Work

### M0 — The move on disk: fixtures and the open facts

A spike: its deliverable is knowledge and fixtures, no product code.

**What exists at its end.** The rig runs from the repository. The recorded move is in the repository as fixtures, a findings file answers each question below, a probes test holds the fixtures to the facts this design rests on, and every section of this document that an answer changes has been rewritten.

**What it touches.** `spikes/protocol-probe/bg-move/` (the rig, already committed), `spikes/protocol-probe/fixtures/uxwave/bg-move/` (new), `spikes/protocol-probe/findings-uxwave-940-bg-move.txt` (new), `spikes/protocol-probe/bg-move.test.mjs` (new).

**It starts from the committed rig.** `spikes/protocol-probe/bg-move/` holds `bgmove.py` (a real engine in a tmux pty under a scratch home, with the scripted model stub `stub.py` and the sminos plugin loaded from a checkout), `registry.py` (what the registry, the jobs, the transcripts and each bridge's `/status` hold at each sampled moment), and the logging plugin `probe-m` with its command pipe `cmdpipe.py`. Every machine path comes from the environment (Concrete Steps). The rig was copied in from outside the repository and has been compiled and imported there but not run against an engine since: M0's first act is one run of `registry.py` as Concrete Steps gives it, and a fix to the rig for whatever the copy broke, committed before anything is recorded. Every fixture M0 commits is made by the committed rig, so each can be made again at the next engine pin. The rig is extended in place for the questions below; no run's output is committed.

**What to record** (each a fixture set: the old transcript, the successor's, the registry and job records at each sampled moment, each bridge's `/status`, and the old bridge's stream):

1. The plain move (←, then a prompt to the successor, then the return): the baseline fixture M1 to M5 test against.
2. The registry at 100 ms steps through the first five seconds: the order of `parkedJobId`, `jobs/J/state.json`, the worker's record and the `continued-in` row.
3. `/background` instead of ←: does it write `continued-in` and park the terminal the same way?
4. A turn running at the move: is the successor born at once; is `continued-in` still within X's last 64 KiB once the turn is over; and are X's later rows in Y? If a row with a `uuid` follows the `continued-in` row in X, the seam rule of §1 and §3 would read the move as a resume of X; that is one of the answers that stop the work. This is judged after a stated point of completion (the turn's end as the debug log shows it, then five seconds of no write to either file), over **transcript-bearing rows** only: rows with a `uuid`, compared by uuid. Trailing bookkeeping in X (`last-prompt`, `cost-state` and the like, which carry no uuid) is expected and is no finding.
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
- Four answers stop the work and go back to this document's author: neither trigger of §1 holds for `/background`; a transcript-bearing row written to X after `continued-in` is not in Y, judged as question 4 says (§4); a move leaves a row with a `uuid` in X after its `continued-in` row at all, since the seam rule would then read that move as a resume (§1, §3); a command other than the move writes `continued-in` (§1's guard would then need more than the row).
- The probes test asserts on the fixture files alone. It imports nothing from `src/`: `summarize` does not read `continued-in` until M1, and M1's unit test is where the real parser meets the fixture (A11).

**What it does not touch.** `src/`, `e2e/`, `test/`.

**What it proves.** A11's first half. The verdict on each of the fourteen questions, written in the findings file and, where it decides something here (§2's order, §3's titles, check and seam, §4's sidecars and late rows, §6's task list and sheet, §8's last line), in that section.

### M1 — The wire's shapes, and the engine host's facts

**What exists at its end.** Every shape this document adds to the wire is declared (Interfaces, "M1"), with the one `WIRE_MINOR` bump, and the charter carries its entry. The engine host reports the facts of Design §1 and §2: with M0's baseline fixture staged under a scratch config home, `fs.sessionChanged` for X carries `continuedIn: Y`, and the registry emits `fs.holderChanged(Y)`, `fs.continued(X → Y)`, `fs.holderChanged(X, none)` in that order. Its fresh read answers custody. Nothing fills or reads the other new shapes yet.

**What it touches.** `src/engine-host/fs/summarize.ts`, `src/engine-host/fs/discovery.ts`, `src/engine-host/fs/holders.ts`, `src/engine-host/fs/service.ts` (the registry's sink to the wire), `src/shared/wire/store.ts`, `src/shared/graph/session.ts`, `src/shared/ipc/schema/fs.ts` and `lane-a.ts`, the event name lists (`src/shared/ipc/names/fs.ts`, `src/shared/ipc/schema.ts`), `src/shared/ipc/wire.ts` with `wire-manifest.json` and `wire-fingerprint.json`, `docs/charter.md`, and their tests.

**Interfaces.** Exposes every schema under Interfaces "M1", and, filled, `TranscriptSummary.continuedIn`, `continuedAt` and `continuedThenWrote`, the two exact reads, the event `fs.continued`, the holders of §2's table, and custody rows in `fs.holders`' answer. Consumes M0's fixtures and its answer 6 (the fork copies no sidecars, so a binding's `earlier` is declared).

**Decisions.** Design §1 and §2 carry them. Local to this milestone:

- `continuedIn` is read from the tail window alone, the last qualifying row; `continuedAt` is the file offset just past that row, and `continuedThenWrote` is whether a row with a `uuid` begins after it in the window. With no such row in the window all three are absent, whatever the file holds further up.
- The two exact reads are served from the file, not from a summary: `fs.continuation` reads back from the end until it finds a qualifying row or the file's start, and `fs.conversationPast` reads forward from its offset. Each reads top-level keys only, as the summary's fragment scan does, so a `uuid` inside a tool's input is not a conversation row, and a row of any size is read whole. They are refused for a path outside the store's `projects/`.
- `rootUuid` is found past the head window in the pass that already finds the launch folder there (`Discovery`'s scan past the head).
- The parked record's first-seen time, which starts `PARK_RESOLVE_MS`, is kept per pid and dropped when the record goes or stops being parked.
- `liveNow` answers a custody row with the parked record's `cwd` and `entrypoint`, under the session custody is on.
- `liveCount` is unchanged: it still counts live records of a session, which a parked record is not. What a follower asks at the seam is M3's.
- `JobStateSchema` stays loose and gains nothing (the job's `sessionId` is already named).
- The chain follower's list of record types that carry nothing keeps `continued-in`: the row draws nothing in a transcript.
- The charter's edits ("The charter's entry") are committed here, with the change to X1's canonical file.
- **`/background`'s order is measured before its rule is built.** M0 did it (answer 3): four `/background` runs (`slash`, `slash-r2`, `slash-r3`, `sheet-slash`), watched every 5 ms and held in `bg-move.test.mjs`, show the job's state naming Y on disk by 25 to 40 ms after Enter and, positively in every run, X's registry record still there when read after the row had been seen (`continued-in-while-registered`); the record was first missing 8 to 15 ms after the row's first sighting. No run shows the record gone before the row, so the rule takes no grace and M1 plays its test on those fixtures. Had a run shown the record gone before the row is written, the rule would take a grace G (the author's ruling, Decision Log 10), and a later engine pin that shows it takes one: every exiting record's `none` waits up to G for X's transcript to end with the row, and a row that lands within G makes the exit the handoff, under the same job-state condition; G is twice the worst gap the runs show between the record's going and the row, capped at `PARK_RESOLVE_MS`, and G and the runs are written into Decision Log 10. A worst gap past `PARK_RESOLVE_MS` goes back to this document's author.
- The registry reads X's last row for the handoff rule with one read from the transcript's end, as `fs.continuation` does, and only when a live record goes.

**What it does not touch.** The index, the driver, the renderer, beyond their schemas. Nothing consumes the new facts yet. One behaviour changes by itself: for up to ten seconds after a park a session reads as held by a background job with no pid where it read as held by nobody. Until M2 builds its refusal, Take over of such a session would stop the job by its id, as it does for any background job; it signals no process.

**What it proves.** A11's second half, A7's registry half, and:

- The wire's gate (`src/shared/ipc/wire.test.ts`) holds the new minor and every new shape; a record, a delivery, a state, a binding and a `known` entry without the new keys still parse, and each with them parses.
- `summarize` on M0's old transcript, read from the fixture file, answers `continuedIn: Y`, `continuedAt` at the byte just past the row and `continuedThenWrote: false`, also after `last-prompt` and `cost-state` rows are appended. On a transcript with no such row, and on one whose row names its own id or sits under another file's id, `continuedIn` is absent. On one whose row is followed by a small row with a `uuid`, `continuedThenWrote` is true.
- **Large rows on both sides.** A transcript whose `continued-in` row has a 150 KiB conversation row before it and a 150 KiB conversation row after it: the summary shows no continuation and its `leafUuid` is unchanged from before the append (the head's), which is the case the leaf cannot settle; `fs.continuation` answers the successor and the seam; `fs.conversationPast` from the seam answers yes. With 150 KiB of `cost-state` rows after it instead: `fs.conversationPast` answers no, with the size read.
- `rootUuid` is read for a transcript whose first 64 KiB are bookkeeping.
- Each row of §2's table: a live worker gives the three events in order with the worker's pid on Y's holder; a readable job with no worker gives Y custody, then one more `fs.holderChanged(Y)` with the pid when the worker registers, or `fs.holderChanged(Y, none)` when the bound passes first; no named successor gives X custody and no `fs.continued`, then the three events when the job appears within the bound, or `fs.holderChanged(X, none)` alone when it does not.
- A job state that first appears after the bound, with no worker: no event at all. A worker's record then going live: Y held and `fs.continued`.
- A worker's record going while the terminal stays parked: `fs.holderChanged(Y, none)`, and the parked pointer does not hold Y again.
- A job written after the registry last read `jobs/` is found by the parked record's own read.
- A parked record is never reported as a `terminal` holder, and a spare is never a holder.
- `fs.holders` answers a custody row for a session in custody, and none once the bound has passed.
- **`/background`.** A live record of X going, X's transcript ending with a `continued-in` row naming Y and the job's state naming Y: with no worker record, Y in custody, `fs.continued(X → Y)`, X `none`, in that order; then Y's pid when the worker registers, or Y `none` when the bound passes first. With the worker's record already live, the three events with its pid. The same going with a row with a `uuid` after the `continued-in` row, with no `continued-in` row, or with no job state naming Y: X `none` alone. Played on the `slash` fixtures as the registry would read them.

### M2 — The index: one record, re-pointed

**What exists at its end.** The index continues a session. Fed one move's events and summaries in any order, it ends with one record: the app id from before, the chain's latest engine id, the owner's state kept, `continuedFrom` naming the old ids. It never removes a row, and it finds an old session that was run again. The engine host is bound to the described transcript. The guards of destructive actions know custody and the chain.

**What it touches.** `src/services/index/migrations.ts` (the table), `sessions.ts`, `source.ts`, `session-search.ts`, `src/services/sessions/record-actions.ts`, `take-over.ts`, `holders.ts` and `service.ts` (the side thread's source), `src/services/owner/folds.ts`, `src/services/spine-root.ts` (`currentTranscriptOf`, the driver's `transcript`), and their tests.

**Interfaces.** Consumes `TranscriptSummary.continuedIn`, `continuedAt` and `continuedThenWrote`, `fs.continuation`, `fs.conversationPast`, `fs.continued`, custody rows in `fs.holders`, and the schemas of `SessionRecord.continuedFrom` and a binding's `runsAs` (M1). Exposes `Sessions.continueSession`, `continuedFrom` filled on every record the index answers, the resolving `Sessions.getByEngineId`, `Sessions.describedSessionOf`, `Sessions.withdrawContinuation`, `Sessions.setApart`, `upsertFromSummary`'s ignored answer, and the binding by described transcript with `runsAs`, on `onBinding` and in `bindings()`.

**Decisions.** Design §3 carries them. Local to this milestone:

- The continuation fact of a summary is handed to the source's rule after the summary's facts are written, on every path that applies a summary.
- A summary of a superseded id is handled before the lookup by engine id, in this order: the divergence check; then, if a row describes it, that row's update; else it is ignored.
- The exact reads are asked in the discovery drain's own waiting step, where it already awaits the folders' warm-up, before the batch they belong to is applied; `applyBefore`, which applies queued summaries early for a write about a session, does not skip a check that is owed.
- How the described transcript's id is stored is the builder's choice (a column through `ADDED_COLUMNS`, null meaning the engine id, or the stored summary's `sessionId`); the search joins need it in SQL.
- `continuedFrom` is filled with one read per listing, not one per row.
- The facts that wait, and the successors' summaries kept with them, are held in the source by successor id, read back from the stored summaries at its start, and dropped at its stop. The source handles `fs.continued` after the queued discoveries of both ids (`applyBefore`), as it does for a holder event.
- `SUCCESSOR_HOLD_MS` is a source option, so tests shorten it.
- `Sessions.bare` is not changed and not used here: a continuation deletes no row.
- `bindRow` changes in one place only: the move of the continuation entries at a rebind (§3). A re-point does not go through it: `bindRow` makes the old transcript a row of its own, which is the opposite of what a continuation wants.
- Take over's resume reads the record after the job's holder ended. If the code reads it before, that order is corrected here.

**What it does not touch.** The driver (it still drops and recreates on the new id; sends in flight are still lost until M4). The engine host's followers (the pane still reads "ended" at the seam until M3). The renderer.

**What it proves.** A5, A6, A9, A12, A13, A14 and A15 at the unit level, A7's index half, and in `sessions.test.ts`, `source.test.ts` and the services' tests:

- **Orders.** With no registry event, both orders of X's and Y's summaries end with one row, the same app id where X's row came first, engine id Y and the owner's state kept. A chain X → Y → Z, with no registry event, in **each of the six orders** of its three summaries, each in a batch of its own: one row at Z, to which `getByEngineId` resolves both X and Y, with `continuedFrom` `[X, Y]`, and no other row was ever announced; the same six orders with a pinned X row, ending on X's app id.
- **A predecessor that already has a row.** X's row exists; Y is written while the app is closed. With Y's summary delivered before X's, and with X's before Y's: one row, X's app id, and no row for Y was ever announced. The same with Y's `sessionKind` null and its root past the head window. A new transcript with X's root that X does not continue into (a plain `--fork-session` copy) gets its own row, as today.
- **The table.** Each line of §3's first table, with what is recorded. For its third line, each of the four cases of the second table ends with two rows, both with the app ids and the state they had, and no `removed` is announced.
- **No second row.** A restart after a move made while the app was closed, with Y's summary read before X's: one row. With X held and its fact waiting, Y's summary makes no row and announces nothing; when the registry reports Y held, one transaction re-points the row and applies Y's summary. With the hold run out first, Y's summary makes a row and the two stay two.
- **Edges.** X → Y, then X set apart, then a fact X → Z: Y's row is unchanged and has no `continuedFrom`; X's row is re-pointed to Z with `continuedFrom` `[X]`; a repeat of X → Y, from a summary or from the registry, changes nothing.
- **An old session resumed while the app was closed.** An index holding X → Y in phase 2, no holder anywhere; a summary of X after a conversation row was appended past its seam: X is a row of its own holding that summary, the edge is `apart`, and `getByEngineId(X)` answers X's row. The same when the appended row is 150 KiB and the summary's leaf has not changed. The same when Y's row was deleted before the summary arrived: Y's files are in the Trash, X's file is on disk, and X is a row. A summary of X that adds only `cost-state` rows is ignored and moves `clear_to`. A failed read decides nothing and is asked again.
- **An edge from the registry.** No edge yet; X's summary, showing a conversation row after its `continued-in` row, arrives first, and X is written no more; then `fs.continued(X → Y)` from a terminal still parked: the edge is `apart`, X's row is unchanged, and Y's summary makes its own row. With X's stored summary holding no `continued-in` row: the exact reads are asked, and decide the same. With X not diverged: the edge is joined, and X's `none`, which arrived while the reads were out, never reaches the row.
- **Deletion.** Deleting a continued row trashes the files of its engine session only; each older transcript's file is still on disk, its edge has no row, its summary at the next scan makes no row, and the deleted session does not come back. A tombstoned transcript that then diverges becomes a row.
- **A split in the middle.** X → Y → Z on one row, then Y set apart: Z's row resolves X and Z and has `continuedFrom` `[X]`; Y's row resolves Y and has none; deleting either trashes its own engine session's files alone.
- **When a fact is applied.** `fs.continued` then the summaries; X's summary with Y neither held nor on disk continues nothing, and Y's holder arriving later continues it; Y's summary arriving while X is still held continues nothing until the registry reports Y held or X's holder ends. Over every order of one move's events, **each record the index announces** names X with X's holder, or the successor with the successor's holder as the registry last reported it: none names the successor with `none` while the registry holds it.
- **A dead successor.** A job state that names Y with no holder event and no transcript continues nothing; a worker's holder then continues it. A holder ending before Y has a transcript undoes the continuation: the row is X's again with X's remembered holder or none. A fact that waited when the app quit is applied after a restart once its successor is held, with no change to X's transcript.
- **Run again, live.** A holder event with a pid for a superseded X in phase 2 sets X apart: X is a row of its own from its kept summary, drawn as a fork, and a later summary of X updates that row. The same event in phase 1 leaves the row naming X, with the edge `apart`.
- **`/clear` after a continuation.** X → Y, then a rebind of the row to N: the entries are on the history row that holds Y; `getByEngineId(X)` answers it; `continuedFrom` is `[X]` there and absent on N's row.
- **The ignored summary.** After phase 2, with Y's search text job queued, a summary of X leaves that job queued, and a search for a word only Y holds finds the session once the job has run.
- **The family.** With a fork F of X born before the move, after phase 2 the continued row is the family's original and F its fork; `transcript_birthtime_ms` on the row is X's.
- **Phase 1.** The binding names X with `runsAs: Y` until Y's summary arrives, then Y with none; `bindings()` answers the same. The row reads as indexed for search, and `currentTranscriptOf` answers X's path. A fork intent and a side thread made then name X as their source's engine session.
- Roots that differ keep the two apart and mark the edge `apart`, and a later summary of X does not join them again. A row whose holder is `self` is not re-pointed. The first prompt and an engine title survive phase 2. The stored folds of a continued session are read from each chain id's file. The one rescan runs once.
- **Guards.** Delete and archive of a session in custody answer `held`. Take over of a session whose fresh read is a custody row answers `refused` with reason `changed`, and its `signal` and `runStop` seams are never called. Delete asks the fresh read about the row's engine session alone.

### M3 — The transcript across the seam

**What exists at its end.** With a pane open on a continued session, a turn open at the move stays open, and the successor's first prompt and reply appear under the history from before the move, with nothing drawn twice and the reader's place kept. Drill-ins into rows from before the move still open, after a restart too.

**What it touches.** `src/engine-host/fs/service.ts`, `holders.ts`, `bindings.ts`, `chain-follower.ts` and their tests; `src/services/index/source.ts` (`flushBindings` and the sync's `known` send what the binding carries); `src/renderer/src/transcript/model/` tests; and, since M0's answer 6 says the fork does not copy sidecars, `sidecars.ts`, `subagents.ts`, `workflows.ts` and the spill reader.

**Interfaces.** Consumes the binding by described transcript with `runsAs` (M2), M0's two fixtures (X, Y), and the schemas of a binding's and a `known` entry's `runsAs` and `earlier` (M1).

**Decisions.** Design §4. Local to this milestone:

- The re-follow at phase 2 needs no new host code if `bind`'s existing re-follow holds for this case; the host test below comes first, and code follows only where it fails. Tail-first is cut by a rebind today (`eventsSnapshot`'s check); that stays.
- What a binding carries beyond the pair is kept by app id, apart from the pair, so the scan's plain re-bind of a pair it already holds does not clear it.
- A follower's "is this session run" (`holders` in `ChainFollower`'s options) is answered by one question that counts the session's live records, its custody, a held successor of its parked pair, its binding's `runsAs`, and the successor its own transcript names as its last word. `pinned` (W7's contest) is not changed.
- The follower already reads every record of its file; it keeps the last `continued-in` row it read and whether a conversation row followed it, and nothing else of it. The row still yields no event.
- A change of Y's holder pokes or refolds a follower bound with `runsAs: Y`, as a change of its own session's holder does.

**What it does not touch.** The chain follower's reading of one file. The renderer's reducer, unless the continuity test fails.

**What it proves.** A2 at the unit level, and:

- **No false exit.** Following X with a turn open and an agent running, the registry's X → `none` with the pair held delivers no `process.exited`. A fresh follow of X bound with `runsAs: Y`, the worker live and no parked record, delivers none at its backfill's end. Y's holder ending while still bound so delivers one, once.
- **A handoff the transcript alone shows.** No parked record was ever read, `fs.bind` for the app id is delayed past the test's end, and the worker for Y is live: the registry's X → `none` refolds X's follower, which has read the `continued-in` row, and no `process.exited` is delivered. With Y not run, one is. With a row with a `uuid` after the `continued-in` row, one is. The `/background` exit of M0's `slash` sets, played as the registry reads it: X's record goes before the worker's is live, Y is in custody (§2, "`/background` hands off by exiting"), and no `process.exited` is delivered then or when the worker registers.
- **The re-follow.** A follow of X, then a bind of the same app id to Y once Y exists, follows Y; a tail-first read after the bind reads Y.
- **Identity over the copy.** Every event of X's backfill whose id comes from a record uuid is given again by Y's backfill with the same id, equal but for `sessionId`. `session:Y:started` is asserted apart: it is new, and it is the only event of Y's copied part that X's backfill did not give.
- **Renderer.** A transcript state fed X's events and then Y's whole backfill has each row once, in order, and the rows it had are the same objects.
- **A cold start.** A host started fresh against an index already in phase 2, bound through `fs.scan`'s `known` alone, holds what the bind would have given; and against one in phase 1, supplies no exit while the worker lives.
- `earlier`: the agent listing and an agent's transcript for a row from before the move are found after the bind, and after that cold start; a spill path under the old id's directory is read; an agent running at the move (M0's `agent` set: Y's `subagents/` links X's file) is listed once, and its rows written after the move reach the follower.

### M4 — Lane A across the move

**What exists at its end.** The driver follows a continued session in place. The ticket's test passes: the old bridge refuses a send with `moved`, the hold re-points, the successor's bridge receives the send under a new key, it enters, and its entry follows.

**What it touches.** `src/services/lane-a/driver.ts`, `deliveries.ts`, `state.ts`, `src/services/spine-root.ts` (the hold), `test/support/fake-bridge.ts` (a bridge that says `moved`, refuses with it before its duplicate mark as the real one does, and can lose a post's answer), and their tests.

**Interfaces.** Consumes `SessionRecord.continuedFrom` as the index fills it (M2) and the schemas of `LaneADelivery.code`, `resentAs` and `LaneAState.moving` (M1). Exposes those three filled, `MOVING_REASON`, `MOVED_REASON`, `MOVE_WINDOW_MS`.

**Decisions.** Design §5 carries the tables. Local to this milestone:

- One window, `MOVE_WINDOW_MS`, bounds the drain, the wait of a `moved` refusal for its re-point, a held place, and the wait for the successor's bridge; it is a `LaneATiming` value so tests shorten it.
- A send records whether any post of it was ever lost; that, and nothing later, is what makes a `moved` answer to it ambiguous.
- The successor's counter is seeded in `deliveries.json` at the re-point, and the old places' keys are allocated from it then, in arrival order, before the lane takes any new send.
- The session's follow reads the transcript the record describes (`locate`), which changes at phase 2 with no change of engine id; a follow whose path changed starts its ledger again.
- A carried send keeps its `at`.
- The two lanes' entries are reported together until the old lane's expire (`keepMs`).
- `accepted(engineSessionId)` still matches the current id only: a request raised under the old id cannot be answered after the move.

**What it does not touch.** The renderer: until M5 the strip shows a carried send's old entry as "Not sent", and the composer gives way to the holder's notice for the seconds of the move. The remote adapter.

**What it proves.** A3, A4 and A8 at the unit level, in `driver.test.ts`, `deliveries.test.ts` and `state.test.ts` against the fake bridge:

- The ticket's test, as above.
- **Order, of posts and of keys.** A is taken by the old bridge, B is queued behind it, the hold re-points, C is sent, and the successor's bridge is live before the old bridge names A. The fake bridge drops a key at or below its mark, as the real one does. Nothing is posted to the successor until A's key is named on the drain. Named `refused`/`moved`: the successor receives A, B, C in that order, under three keys that rise in that order, takes all three, and all three end `entered`. Named `entered`: it receives B, C, under rising keys, and A's reserved key is never posted. Never named: it receives B, C when the window ends, and A is `unconfirmed`.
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

**What it proves.** It is the last milestone: every item of Acceptance as written, in `e2e:lane-a` and `e2e:remote` on the Mac lane and in the unit suite, the second with no case changed (A10). And:

- The strip: an entry whose delivery gains `resentAs` takes the new key and reads the carried line; it leaves when the new delivery enters; a carried send that is then refused reads "Not sent" with its reason.
- A held session whose state is `moving` has a composer whose send is open and whose other controls are closed with the reason; one whose state is `starting` without it has the holder's notice, as today. A holder with no pid draws no Take over and no Attach.
- The sheet: with a question on X's record and one on Y's, each waiting line opens its own sheet, and the panel opened with no item shows Y's.
- A durable job made under the old id reads as this session's; the usage pin made under the old id is found; a file link from a drill-in drawn before the move opens after it.
- A row hidden in the sidebar (`src/renderer/src/stores/hidden.ts` keeps it in the layout by app id) whose transcript a continuation fact then names, as predecessor or as successor, is still there and still hidden: with both rows existing before the fact, in `e2e:lane-a`.

## Concrete Steps

All from the worktree's root.

Class 1a, at the end of every milestone:

    scripts/ci-gate.sh <worktree> --gates static,unit,probes

It prints one line per gate and ends `GREEN <run-url>` or `RED <failed>/<total> <run-url>`.

One file while iterating (never the whole suite as a gate, which the script runs):

    pnpm exec vitest run src/services/index/sessions.test.ts
    node --test spikes/protocol-probe/bg-move.test.mjs

After a wire change:

    pnpm wire:manifest

`src/shared/ipc/wire.test.ts` then holds the new `WIRE_MINOR`; before the manifest is regenerated it fails naming the minor to set.

The e2e groups, on the Mac lane (M5), queued through the dispatching session:

    scripts/ci-gate.sh <worktree> --runner macos --gates e2e:lane-a
    scripts/ci-gate.sh <worktree> --runner macos --gates e2e:remote

M0's probe, on a machine with engine 2.1.333 installed, tmux, and a checkout of the doperpowers repository at sminos 1.71.1 or later. The committed scripts take the engine binary, the sminos plugin directory and a scratch root from the environment, and write a run directory holding the scratch home, the debug log and a report:

    BGMOVE_ENGINE=<engine binary> BGMOVE_SMINOS=<sminos plugin dir> BGMOVE_ROOT=<scratch dir> python3 spikes/protocol-probe/bg-move/registry.py

It prints the path of its report, `<scratch dir>/runs/<run>/registry.json`. In a run that reached the move, the report's `moved_3s.transcripts` shows the old transcript with one `continuedIn` id and its `moved_3s.registry` shows the terminal's record with a `parkedJobId`. A run that did not reach the move is no evidence of anything.

## Interfaces and Dependencies

What must exist, by name, at the end of the milestone that makes it.

**M1, every shape on the wire** (declared here, with the one bump; filled by the milestone named).

- `src/shared/wire/store.ts`: `TranscriptSummarySchema` gains `continuedIn: SessionIdSchema.optional()`, `continuedAt: z.number().int().nonnegative().optional()` and `continuedThenWrote: z.boolean().optional()`, all three present or all absent. Absent from a producer of an older build. (Filled by M1.)
- `src/shared/ipc/schema/fs.ts`: two commands owned by `engine-host`. `'fs.continuation'`: input `{ sessionId }`, output `{ successor: SessionId, at: number } | null`. `'fs.conversationPast'`: input `{ sessionId, offset: number }`, output `{ rows: boolean, size: number }`. Each rejects when the file cannot be read, which its caller takes as no answer. (M1; asked by M2.)
- `src/shared/ipc/schema/fs.ts`: the event `'fs.continued': z.strictObject({ sessionId: SessionIdSchema, successor: SessionIdSchema, jobId: z.string().nullable() })`. (M1.)
- `src/shared/ipc/schema/fs.ts`: `FsBindingSchema` and `FsScanKnownSchema` each gain `runsAs: SessionIdSchema.optional()`, the record's engine session where it is not the described transcript's. (M2 puts it on `BindingChange` and `bindings()`; M3 sends it in `fs.bind` and in `known`, and reads it in the host.)
- The same two schemas gain `earlier: z.array(SessionIdSchema).optional()`, since M0's answer 6 says the fork leaves X's finished sidecars behind. (M3.)
- `src/shared/graph/session.ts`: `SessionRecordSchema` gains `continuedFrom: z.array(SessionIdSchema).min(1).optional()`. (M2.)
- `src/shared/ipc/schema/lane-a.ts`: `LaneADeliverySchema` gains `code: z.string().optional()` (a refusal's code, as `LaneASendOutput` already has) and `resentAs: DeliveryKeySchema.optional()`; `LaneAStateSchema` gains `moving: z.literal(true).optional()`. (M4.)

**M1, the engine host.** `src/engine-host/fs/holders.ts`: `HolderDeps.continued?: (sessionId: SessionId, successor: SessionId, jobId: string | null) => void`; `export const PARK_RESOLVE_MS = 10_000`; `liveNow` answers custody rows.

As built by M1 (`17ef7b9b1`, `cc06a1d7b`; `WIRE_MINOR` 73 at the merge of 2026-12-01, master having taken 72 for the Task Board B6; built as 72 against master's 71):

- `fs.continuation` and `fs.conversationPast` are main-only commands, as `fs.scan` and `fs.bind` are (`mainOnlyCommands` in `src/shared/ipc/names/fs.ts`), graded `internal`, and among `PATH_COMMANDS`; served by `src/engine-host/fs/continuation.ts`. `fs.conversationPast` refuses an offset past the file's size, and its `size` is the end of the last whole line it read, on both answers, and never below the offset asked (the offset itself when no whole line was read) (§3, "A negative covers whole lines only"; the review of M1).
- The registry reads job states it could not read before: on 2.1.333 a job's `updatedAt` is an ISO string, which `JobStateSchema` refused, so every job state was dropped. The reader (`fitJob` in `holders.ts`) drops an optional field whose type does not match; the wire's schema is unchanged.
- Custody on the old session carries the parked record as its `registry`; custody on the successor carries `registry: null` and the job's state. `liveNow` builds each custody row from the record that gives the custody.
- A record "goes", for `/background`'s rule, when it is no longer live: its file is gone, its process is dead, or its pid now names another session. It is read as a handoff only when nothing else holds X and that pid did not park in place. A handoff is held in memory only and dropped past the bound with no worker, or once its worker has come and gone; a worker that registers after that holds Y through its own record with no `fs.continued`, and the transcript's fact (§1) is what continues the session then.
- A `/background` exit whose transcript ends with its `continued-in` row naming Y, but whose job state cannot be read and parsed as it is now (a `stat` that fails, a file that will not read or parse; the registry's last-read copy never stands in), is held as custody on X (`{background_job, pid: null, jobId: <Y's first eight>}`), in the published holder and in `liveNow` alike, so every guard refuses it once M2 builds custody's refusal (until then Take over may stop the job by its id, as M1's "What it does not touch" says; it never signals the departed pid), and decided again at each read: the job's state naming Y makes it the handoff, one that names another session, or `PARK_RESOLVE_MS` after the record went, gives X `none`. A transcript that cannot be read, is not the store's, or does not end with the row, or a job state read fresh and found absent, is an ordinary exit at once. No departed pid is reported as a holder (the review of M1).
- A recompute emits every holder change that is not `none` before every `none`, across all sessions, which gives §2's order for a move's pair.
- The scan past the head looks only for what the head lacks (the launch folder, the root, or both). A root whose row's `uuid` lies past the first 64 KiB of that line stays unknown.

**M2, the index.**

- `src/services/index/sessions.ts`:
  - `continueSession(from: SessionId, to: SessionId, source: 'transcript' | 'registry'): { outcome: 'continued' | 'recorded' | 'apart' | 'kept-two' | 'none'; appId: AppSessionId | null }`;
  - `setApart(from: SessionId, to: SessionId, summary: TranscriptSummary | null): SessionRecord | null`: marks the edge `apart` and gives `from` its own row again (the row itself in phase 1, else a row from `summary` or the kept one); answers that row;
  - `applySummary(summary): Upserted | { ignored: true }`: answers `{ ignored: true }` for a superseded transcript that no row describes and that has not diverged (its entry's kept summary is still updated), and for a successor's summary holding no conversation row on a row that still describes its predecessor (phase 2 waits for one), and otherwise what `upsertFromSummary` answers today. Every production path that may meet a superseded summary calls it. `upsertFromSummary` keeps its type and throws for a summary `applySummary` would ignore; it stays for the callers, tests mostly, that hand it a summary known to land (as built by M2: changing its answer touched about 300 call sites);
  - `getByEngineId(sessionId)`: the row with that engine id, else the row its `joined` entry is keyed to;
  - `describedSessionOf(appId: AppSessionId): SessionId | null`: the id of the transcript the record's facts describe; null with no engine session;
  - `withdrawContinuation(appId: AppSessionId): SessionRecord | null`: for a row that describes another transcript than its engine session's, names that transcript's session again and deletes its entry; null, and nothing done, for any other row;
  - `BindingChange` and `bindings()`'s entries: `sessionId` is the described transcript's id, with `runsAs: SessionId | null` beside it.
- `src/services/index/migrations.ts`: `session_continuations` as Design §3 writes it, in `ADDED_TABLES`. Its `app_id` is set null, not cascaded, when the row is deleted.
- `src/services/index/source.ts`: `SourceOptions.successorHoldMs` (default `SUCCESSOR_HOLD_MS = 10_000`).

As built by M2 (`fff8e2259`..`38ecb01eb`, reviewed clean after three fix rounds):

- The described transcript is the column `sessions.described_session_id` (null meaning the engine id), read by the search joins through `coalesce`. `continueSession` takes a fourth, optional argument `{ holder, seamAt, clearTo, summary }`; `withdrawContinuation(appId, holder = none)`.
- `transcriptOfRecord(sessions, appId, env)` in `src/services/spine-root.ts` chooses the described transcript's path in one place (the teller, the board's waker, checkouts); `currentTranscriptOf` stays. The driver's `transcript` checks the engine id first and falls back to the described id.
- **The host's absence word.** An exact read whose transcript the store does not hold rejects with a message beginning `TRANSCRIPT_MISSING` (the constant in `src/shared/ipc/schema/fs.ts`), sent only on authoritative absence: the lookup is strict about an unreadable project folder and searches again when a listed path is gone. Any other rejection is inconclusive and decides nothing. An engine host too old to know the command answers `unknown_command`, which the index reads as "no file" and delete reads as today's behaviour (§8).
- **Custody in the fresh read.** `liveNow` answers Y's custody row also to a query about the parked session X (the session of the record that gives the custody); the published holder of X is unchanged. So delete, archive and Take over refuse X during the ← gap before the `continued-in` row lands. Once the worker's record of Y is live, for `PARK_RESOLVE_MS` from the park's first read, a read naming X answers a row under Y in custody's form (`{ background_job, pid: null, jobId }`, the parked record's folder and entrypoint), so acquire cannot resume X a second time while the index is still deciding; a read about Y, `occupancyOf` and a directory read get the worker's own row only, and past the bound X reads as it does today, so a terminal left parked does not fence a resumed X for good. Delete also re-reads the record after its guard and re-authorizes when it changed, and asks `fs.continuation` as a backstop, refusing with `stop_unconfirmed` when that read fails; the backstop asks only about a successor that resolves to no record or to this one, so two records drawn as two do not hold each other's delete. Take over checks custody anywhere in its second fresh read before narrowing to its own rows, refuses at its deadline when the index has not settled, and its custody refusal reads "The session is moving to the background; try again in a moment."
- The source bounds its reads: `HOP_LIMIT = 16` transcripts per walk, `READ_ROUNDS = 8` read rounds per drain round; a read that fails decides nothing and is asked again, and a summary that waits on one is held under `SUCCESSOR_HOLD_MS`. An exact read's answers belong to the drain round that asked them and are dropped when its apply ends: a summary that arrived since, or a kept one applied later, reads afresh. A `session.status` whose engine id is a joined superseded id, not the record's own, is ignored whole, so a status replayed at reconnect cannot bind the continued row back to X. The check runs inside the status's write, after the drain of the summaries queued before it, so it reads the record those summaries leave. Newer definitive evidence about X (a summary showing its row) supersedes a pending or failed divergence read.
- The one rescan runs as a writable index opens, keyed in `index_meta`, marking only rows an older build wrote.
- `BindingChange` and `bindings()` carry `runsAs`; nothing sends it to the host until M3.

**M3, the host across the seam** (as built, `ada8b5e7e`, `351e981a4`, `00102bf29`, `f7dc1a8a2`; reviewed clean after two fix rounds):

- `fs.bind` and a scan's `known` carry `runsAs` and `earlier`, each left out when empty (absence means none); the host keeps them by app id apart from the pair. `earlier` is computed by the index: the row's `continuedFrom` less the bound id, and a change of the chain alone (a join into T(Y), a split, a `/clear` history row) is announced as a binding change. The source re-reads its bindings just before a scan, so a stale scan cannot clear a newer chain.
- `ChainFollower` takes a separate option, `runs(successor)`, for the exit decision; `holders` is unchanged, since it also feeds the terminal-rewind rule's second-writer count. A follower counts its conversation as run by its own process first; it borrows the running of a held pair's successor (the registry's `successorsOf` answers every held pair of a session), its binding's `runsAs`, or the successor its transcript names, except a successor its transcript was written past: divergence is kept per edge, so a resumed X still exits while Y runs, and a resumed X moved again is carried by its new successor. The host remembers each successor from `fs.continued`, so a later change of Y's holder reaches X's follower after the registry has dropped the pair.
- Sidecars across the chain: agent listings stay per folder and each bound session gets a merged list, newest folder first, one entry per agent; a write in X's folder through Y's link reaches the agent's follow. Workflow runs merge by run id under one presence rule (`WorkflowReader.has`: a snapshot file or a journal directory). The spill reader needed no change: copied rows carry X's absolute path.
- A turn the move waited for (M0's `busy-wait`) stays open until the next prompt: nothing on disk ends it and no exit is supplied while the conversation runs.

**M4, the driver.**

- `src/services/lane-a/driver.ts`: `SessionHold` gains `continuedFrom?: readonly string[]`; `LaneATiming` gains `moveWindowMs` (default `MOVE_WINDOW_MS = 10_000`).
- `src/services/lane-a/deliveries.ts`: `SeqStore` gains `seed(session: string, past: number): void`, which raises a session's last allocated seq to at least `past`, written before it returns. The old places' keys are then taken with `allocate`, in arrival order.
- `src/services/lane-a/state.ts`: `SessionFold.moved(): { successor: string | null; alias: string | null } | null`; `MOVING_REASON = 'moved to the background; connecting'`; `MOVED_REASON = (name: string | null) => string`, "the session moved to the background (← in the terminal)" and, with a name, "; it continues as <name>".

As built by M4 (`0c4c76e3d`..`b3d9cdaa1`, reviewed clean after two fix rounds):

- `SeqStore.last(session)` beside `seed`; the successor's lane calls `adopt(old)`, which seeds the counter and reserves every old place's key in one synchronous step before any new send. The driver keeps each app session's highest key across a drop for its run and seeds the next counter past it, so an undone continuation never reissues a key the strip still holds.
- A move is over, and the successor's gate opens, only when its `/status` is live, its state stream's snapshot has arrived, and the fold does not say moved; until then the successor reads `starting` and refuses every op, a send included, before a key is taken.
- While `moving`, every op but a send is refused with code `no-bridge` and `MOVING_REASON`. A control admitted under one engine id and posted after a re-point is refused locally with code `moved` ("…nothing was sent"); `answer` keeps the socket it read the request from.
- **The `/background` gap.** A bridge that said moved, by its stream or by a `deliver` answer, and then went away keeps its notice and its waiting lane for `MOVE_WINDOW_MS` from the lane's wait (`DeliveryLane.awaitingSince`), so a send queued then is carried at the re-point rather than refused. A bridge that went away with its process (no holder runs and none is in custody) keeps the sends queued behind its head, unposted, for the same window (`DeliveryLane.keepUnposted`), and the re-point carries them; they are refused at the window's end, when a bridge answers `/status` again, or when the session is dropped (an ordinary exit's `none`, normally within the registry's poll). While they wait the lane stays shown, `bridge: 'none'` with the unbridge reason and nothing drivable, and `DeliveryLane.refuseUnposted` refuses them while that state still shows them, before it goes null; with nothing queued behind the head nothing is kept, and a plain exit publishes null at once. Where the old stream ends inside the window, `DeliveryLane.fatesGone` settles every held send `unconfirmed` except one whose first post is still out with no earlier post lost: that one waits for its answer, and `moved` carries it. The window's end still releases everything.
- Keyed `refused/moved` proof outranks a resync and a late HTTP answer. Once a send that had a lost post waits for the re-point or is held on the drain, no later HTTP answer settles its place. At the window's end the waiting sends are refused while the state still shows the move, so the strip receives their fate.
- Exceptions to §5's letter, documented where decided: the `delivered` fold does not keep `successor` (the `session` `moved` lines carry it), and `read` maps the moved refusal to `no-bridge`.
- Recorded, not built: a second move inside the first's window ends the first move first.

**M5, the window.** `PENDING_SEND.moved = 'Moved to the background · sending again'` in `src/renderer/src/composer/PendingSends.tsx`.

As built by M5 (`69bfaaeff`..`47d961911`, reviewed clean after four fix rounds):

- **The turn while moving is not known.** While `moving`, the driver reports the turn as `running: false, unknown: true`, and `turnAtRest()` reads a turn that is not known as not at rest; `TranscriptSlot`, `RemoteTranscriptSlot` and the computer-use strip use it, so an open turn stays open through the move (A2).
- **A carried send's fate while the successor is gated.** `DeliveryLane.settlePlaces()` settles each old place as soon as its fate is known, gated or not, and posts nothing; before it, a carried send's old entry gained `resentAs` only when the gate opened, and the strip kept reading "Sending…" through the move (found by the first Mac run of `e2e:lane-a`).
- **Controls while moving.** Every control but send is closed with `MOVING_REASON`, Take over included; plain sends wait for the successor and `/` commands are refused. A holder in custody offers neither Take over nor Attach, in the holder actions and in the row menus, under one predicate in `src/renderer/src/sessions/holder-custody.ts`.
- **The sheet.** `selectShownSheet` shows the sheet an item named only while the app session still owns it, else the session's own (its current engine session's, else the newest chain id's); the panel and its tab count use it. A9's routing is proven at renderer level (two real attention items through `showWaiting` and `openSheet`, then a split).
- **Files.** `named.ts` admits any id of the chain and searches the transcript's own folder first, then the chain newest first; its in-memory search entries are keyed by the chain, so a miss cached under an old chain is not reused.
- `task-list.ts` is unchanged (M0's answer 11).
- **The e2e case.** `e2e:lane-a` stages the move in M0's recorded order (the job, the park, the seam, the successor in custody, then the worker) with real store files and two Unix-socket fake bridges, and records the window's `session.changed` engine-id and holder pairs and the strip by a DOM observer.

No new library is used.

## The charter's entry

M1 commits these edits to `docs/charter.md`, with the change to X1's canonical file (`src/shared/graph/session.ts`). They describe the work as it stands when the branch lands.

At the end of §13's X1 paragraph:

> Amended 2026-12-01 (UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`), additive: the session record gains one optional field, `continuedFrom`, the engine session ids the app session had before its current one, oldest first, each superseded when the engine moved the conversation to a new session id in another process; absent means none. It is read from the index's table `session_continuations`, added through `ADDED_TABLES` with no `user_version` change. A build that does not know the key drops it and keeps the record. An entry is one edge, from an old id to its successor, added only by a continuation the engine's own files state. It is removed when a continuation is undone before its successor wrote anything, it stops counting when its old session is run or written to again or proves not to be repeated by its successor, and at a `/clear` it moves with the conversation to the record made for the old transcript. No record is ever removed by a continuation. Deleting a continued record trashes its current transcript alone: each older transcript stays on disk, kept from becoming a record by its edge, until it is written to again, when it is a record of its own, or the engine removes it. The holder `background_job` with a job id and no pid is custody, as §19's entry of the same date defines it.

In §19, appended:

> - 2026-12-01 (owner; UX wave, board ticket 940; `docs/doperpowers/specs/2026-12-01-continued-session-design.md`): an app session follows its terminal session to the engine's background host. On engine 2.1.333, ← ("for agents") or `/background` in a terminal forks the conversation under a new session id in the background host's worker (`--fork-session --resume`) and writes a `continued-in` row to the old transcript; ← leaves the terminal's process as a viewer with its registry record parked (`parkedJobId`), while `/background` ends the terminal's process, so its record goes and none is parked (`spikes/protocol-probe/findings-uxwave-940-bg-move.txt`). MAWS reads those facts (D-1 holds: files the engine writes, nothing patched) and keeps one record: its engine session id becomes the successor's, X1's new `continuedFrom` names the ids before it, and a transcript the index holds as superseded makes no record. Three statements are narrowed by it. §4.4's rule that discovery makes a record per transcript does not hold for a superseded transcript. X11's disk rule (A-16) does not draw a continuation as a fork, since its superseded transcript is no family member, and a continued record keeps its conversation's root and earliest birth time for the family's order; the rule stands for every other `--fork-session` copy, for an old session someone resumes again after the move, and for two records that both existed before the continuation was known, which stay two. §12 C4's *Holder detection* gains custody: a parked record is still never the holder of its own session as a terminal, but for at most ten seconds after it is first read parked it puts the holder `background_job` with its job's id and no pid on its successor, when the job's state names one and the worker has not registered, or on its own session, when nothing names a successor yet; past that bound only a live worker's record holds the successor. A `/background` exit, which parks nothing, is read as such a park, with the moment the terminal's record went as its first reading, when the exiting session's transcript ends with its `continued-in` row and the job's state names the successor. Custody names no process: it is never signalled or stopped, the registry's fresh read (`fs.holders`) answers it, and Take over, delete and archive refuse a session in it. X2 gains, additively, the event `fs.continued`, the reads `fs.continuation` and `fs.conversationPast`, `continuedIn`, `continuedAt` and `continuedThenWrote` on the transcript summary, `runsAs` and `earlier` on a binding and on a scan's known entry, `code` and `resentAs` on a lane A delivery, and `moving` on a lane A state. On another machine the old row is still withdrawn and the successor listed anew; keeping the row there is a ticket of its own. A `/clear` typed in a terminal stays a new session. Alternative rejected: a new record for the successor that inherits the old one's state, which would move or alias everything keyed by the app id (drafts, attention items, side threads, reader state, tabs, layout).

## Decision Log

1. **2026-12-01, the verification.** This document gets one independent spec review; its execution section, having more than one milestone, also gets the `doperpowers:adversarial-reviewer` agent's buildability review; the branch gets doperpowers:review-code at the xhigh rung at its end. The stakes set it: the work changes which engine session a record names, in the index every surface reads, and a wrong merge would hide a conversation's history or join two that are not one.
2. **2026-12-01, the owner.** Proceed now. M0 to M5 first; other machines' viewers last, and separately (entry 8).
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
   - *Other machines.* The brief kept the listing under the chain's first id at the owning machine's endpoint. A viewer is served by sminos through the endpoint, sminos's `member` frame carries no earlier id, and the viewer signs the session id it acts on, which the endpoint may not rewrite. Design §7 records this as the input of that separate work. The brief's test path `src/endpoint/rl10/members.test.ts` does not exist; the tests are under `test/endpoint/`.
   - *The old bridge's `/status`.* It does not change at the move (the probe's report), so `classify` cannot see it; `moved` is read from the stream alone.
4. **2026-12-01, the owner's rulings on the three open forks.** The glyph stays "Live as background job" after the move, also once the person is back at the terminal's prompt. The three new strings are used as written: "Moved to the background · sending again", "moved to the background; connecting", and "the session moved to the background (← in the terminal)" with "; it continues as <name>". The transcript gets no mark at the seam. Design §6 states each as the product's requirement.
5. **2026-12-01, the two reviews.** The independent spec review and the adversarial buildability review both returned needs-attention. Nineteen findings; all taken, each with its test in the milestone that owns it. What changed in the design:
   - *Sends.* (1) A `moved` answer proves a send did not enter only when it answers the send's first post, or when the stream names the send's key: the bridge answers `moved` before its duplicate mark, so a retry's `moved` says nothing of a first copy whose answer was lost. Such a send waits for its key or ends `unconfirmed` (§5's table). (2) Keys could repeat across the move, the writer being the machine's and seqs counting per engine session; the successor's counter now starts past the old session's (§5). (3) A send queued behind one in flight, or typed during the move, could enter first; every unsettled send now keeps its place and the successor's lane never posts past a place whose fate is unknown (§5, "places").
   - *The index.* (4) A chain rebuilt from summaries in the order Z, Y, X found no row at Y; a successor now resolves through its own continuation to the row it is joined to (§3, T(Y)). (5) A job file that appeared long after the park re-pointed a row to a successor nobody ran; the registry reports a successor only while it is held, both triggers pass one rule, and the parked terminal never holds its own session as a terminal, which had been said two ways (§2's table; §3, "When a fact is applied"). (6) A summary of Y arriving before the registry read the move left a held session naming Y with no holder; a fact for a held X waits for the registry's word, and the id and its holder are one transaction (§3). (7) A `/clear` after a continuation left the old id's entry on the app session that went on to the new conversation; `bindRow` moves the entries with the history (§3). (8) `bare` passed rows holding a channel override or an artifact link; a merge was given a predicate of its own, with each table classed; entry 7 then removed the merge. (9) A successor held without a pid was missing from the registry's fresh read, so Take over read it as released and could have signalled the viewer's process, and delete asked about the current id only; custody is in the fresh read, cannot be signalled, and every destructive action asks about every id it acts on (§2; §3, "Guards"). (10) An ignored summary of X still replaced Y's queued search job; the upsert answers that it ignored the summary and its caller stops (§3). (11) Phase 2 wrote Y's birth time on the row and would have made an earlier fork the family's original; the family's root and birth time are the conversation's (§3, "The family"). (12) A fork or side thread in phase 1 named Y, which has no transcript; they name the described transcript (§3). (13) The sheet's panel showed one sheet for an app session that can now have two; each line opens the sheet its item came from (§6).
   - *The reader.* (14) The host supplied `process.exited` at the seam; a follower counts its conversation as run while its successor is, by the registry's own pair and by the binding's `runsAs` (§4). (15) M3's proof of equal ids covered `session.started`, which is keyed by engine id; it now covers the uuid-derived history and asserts the new start apart. (16) A host started cold binds through `fs.scan`'s `known`, which carried nothing of the chain; a `known` entry carries what a binding does (§4).
   - *M0.* (17) A11 could not pass in M0, which may not touch `src/`; it has two halves, the second M1's. (18) M0 commits the rig first; the late-row stop compares transcript-bearing rows by uuid after a stated point; which session is live is decided by a unique prompt; missing evidence is inconclusive.
   - *Other machines.* (19) The viewer seals the listing's id and the endpoint reads it, so an endpoint that kept the listing under the first id could not deliver to the successor. §7 was redesigned around a viewer that keeps the address; entry 8 then moved that work out.
6. **2026-12-01, the author, from finding 9's second half.** A live holder of the old id is more than a veto on deletion: it means someone resumed X after the move, and X's later turns would be ignored as a superseded transcript's. Design §3 adds "A superseded session that runs again is its own session again", with X's last summary kept in its entry so the row can be made at once. For a MAWS that was not running when X was resumed, Design §1 counts a `continued-in` row only while it is the transcript's last word. Together they replace what had been M0's fourth stop condition (the terminal live on X again); that case is now designed for, and M0's questions 4, 9 and 10 inform it.

7. **2026-12-01, the second round of the two reviews.** Most of the first round was confirmed resolved. Eight items were ruled to be fixed, each with its test in the milestone that owns it:
   - *An old session resumed while the app was closed.* A joined X's summary was ignored, so a turn written to X by a resume was hidden and deleting the continued session trashed it. The seam is kept in the edge, and every summary of a joined X is checked for an advance past it before it is ignored; a terminal still parked cannot join the two again (§3, "A superseded session that runs again"; M2).
   - *An old session that moves again.* The guard "an entry for X already exists" discarded X → Z after X → Y was set apart. Entries are edges, keyed by both ids, and the refusal is the edge's (§3; M2).
   - *A split in the middle of a chain.* Setting Y → Z apart left X's entry naming a row whose chain no longer reached it. The split takes only the id that split; X stays with Z's row, whose transcript holds its history; `continuedFrom` is the row's joined ids, not a walk of links (§3; M2).
   - *Ordered keys.* Places were posted in order but numbered as they were taken, and a bridge drops a key at or below its mark. The successor's keys are reserved at the re-point for every old place, in arrival order (§5; M4).
   - *Absorbing a row.* A row's hidden mark is kept in the window's layout by app id, which no predicate over the index can see. A continuation now deletes no row: it decides where a transcript lands before a second row is made, and two rows that both exist stay two. The class table of the first round's finding 8 is gone with the merge it guarded (§3; M2).
   - *Protected and unprotected rows.* The merge, §8 and M2's proofs disagreed. §3 writes the four cases, all two rows; §8 and M2 say the same.
   - *An exit from a handoff only the transcript shows.* A follower refolded by the registry before any binding or pair reached the host supplied an exit. It reads its own last word and asks about the successor first (§4; M3).
   - *The rig.* M0's first step needed the rig in the repository. It is committed (`2ffd77d33`), sanitized, and M0 starts from it.
   One rule was the author's, to keep the first round's finding 4 (a chain rebuilt from summaries ends in one row in every order) once no row may be deleted: during a scan a background session's first row waited for the scan's end. Entry 9 replaced it.
8. **2026-12-01, the owner's ruling applied: other machines' viewers are a ticket of their own.** The owner's word was "RL2 last, separately". The second round put four findings on the first revision's §7 (the renderer's part in filing a listing, a withdrawal arriving before its pair, an address taken again by a resumed old session, policy signed against the listing's id), each needing a design of the viewer's identity. M6, its capability and message, and the remote half of A10 are removed. §7 keeps what is known as that ticket's input, and A10 holds this document to today's behaviour on a viewer.

9. **2026-12-01, the third round.** The send-order repair holds. Four items remained, all about an old session that is resumed and diverges and about the order things arrive in; each was ruled to be fixed by simplifying, not by another guard:
   - *Delete never trashes a predecessor's transcript.* Deletion had trashed the whole chain's files, behind a guard that asked about every chain id; an old session resumed while the app was closed, and the continued one deleted before the next scan read it, would have lost its new turn. Deletion trashes the current transcript alone; an older one stays on disk under its edge, a tombstone, until it diverges or the engine removes it (§3; M2; A12, A14).
   - *The seam is a place in the file.* It had been the summary's leaf, and `summarize` takes the leaf from the head window when no whole conversation row fits in the tail, so a divergent turn of one large row left it unchanged. The seam is the byte offset past the `continued-in` row, and divergence is a conversation row in the bytes past it, read exactly; a window that does not hold the answer is never the answer (§1; §3; M1's test with 150 KiB rows on both sides).
   - *A new transcript looks for its predecessor.* Y's summary can come before X's, and `sessionKind` cannot be trusted to mark a successor. Before any new transcript's row is published, the rows with its root uuid and the registry's pairs are asked for their continuation, followed forward on disk; a fact is followed forward the same way. This replaces the wait for a scan's end, and with it every order of a rebuilt chain ends in one row (§3; M2).
   - *An edge from the registry is checked.* A terminal left parked reports its pair after its old session diverged. The registry's edge passes the same divergence check before it is accepted, and is recorded `apart` if X has diverged (§3; M2).
   The root uuid is read past the head window, since the predecessor check leans on it (M1).

10. **2026-12-01, ux-wave, after M0: `/background` parks nothing; the exit is recognised as a handoff by the tail row.** M0's answer 3: `/background` ends the terminal's process, its record goes, and the worker's record follows 0.22 to 0.34 s later, so §2's rule that a moving session never reads held by nobody could not hold for it, and the person would meet a resume offer and "May not have arrived" on the very move this work makes seamless. The author's ruling: when a live record of X goes and X's transcript ends with a `continued-in` row naming Y, with the job's state naming Y, the registry treats the going as a park (§2, "`/background` hands off by exiting"): Y held or in custody, `fs.continued` in §2's order, bounded by `PARK_RESOLVE_MS`. "Ends with" keeps Decision Log 6's resumed old session out. Lane A, the follower and the guards are unchanged: they already read custody. *Weighed and lost:* accepting the gap and writing it into §8. M1 measures the row's place in the exit's order before building the rule. If the record can go before the row is written, every exiting record's `none` waits up to a grace G for the row, G being twice the worst gap measured, capped at `PARK_RESOLVE_MS`: a short delay before an ordinary exit reads as held by nobody costs the person nothing visible, while a check made after `none` was published comes after lane A has dropped the session, and a rule keyed to a fresh job nearby would tie unrelated sessions' timing together. M0 then measured it (answer 3, four runs, the watcher reading X's record again after seeing the row in each poll): in every run X's record still existed after the row was on disk, so no grace is taken.

11. **2026-12-02, the coordinator's rulings on the whole-branch panel.** The xhigh panel on `175ae9bb6..378e35f40` returned 34 findings. Nine are fixed on the branch, each with its test:
   - *An estimated seam is not evidence* (sweep#1). With no `continued-in` row read, the registry's fallback took X's last indexed size for the seam, so a ← just after a reply read X's last turn as divergence and set the edge apart, two rows for good. An unknown seam never sets an edge apart; the edge waits for the row, or reads it exactly.
   - *An exact read that names Z refuses a stale X → Y* (scalpel-1#1), instead of falling back as if no row had been read (A14's second move).
   - *A replayed exit for a superseded id* (scalpel-1#2) is ignored, so a reconnect cannot rebind the continued row to X.
   - *The holder guard matches a predecessor* (scalpel-2#1) once Y has a pid and the index is still deciding: acquire cannot resume X a second time and take-over cannot read "released". The match fences the guard and never authorises stopping Y.
   - *A never-posted send survives the bridge's close* (scalpel-3#1): `/background`'s exit can close the bridge before the re-point, and the move window keeps the place the table carries.
   - *Exact-read answers are scoped to the batch that asked* (scalpel-5#2), so a stale negative read of X cannot let Y publish as a row of its own.
   - *The drain's close waits for a first POST still in flight* (scalpel-3#3), and a later `moved` reply that proves non-entry carries the send rather than offering Send again.
   - *The delete backstop* (scalpel-2#4) does not refuse deleting X when X and Y already hold distinct app records (a move from before this build, drawn as two).
   - *Phase 2 needs a conversation row in Y's summary* (scalpel-4#5), not a zero-byte one, which protects the withdrawal.
   Nine groups are shipped with, one row each in `docs/tech-debt-tracker.md` dated 2026-12-02: restart and closed-app ordering, custody edges, a split's agent and sidecar views, inherited agent files across a worktree move, the follow's rebind at phase 2, the index's holds and drain timing, the exact reads' robustness (5#5 and 5#6 handed to ticket 951 as known costs), a second move inside the first's window, and confinement checked by realpath. Each is rare, self-healing, display-only or inside a recorded not-built item. *Dismissed:* scalpel-1#5, rechecking roots when Y's root is learnt later: with either root unknown the continuation stands (§3), and the check guards a hypothetical engine (M2's recorded "a root mismatch at a second hop").
   The confirming medium round on the fix range (`dd5e922c0..422decb0f`, the coordinator's last review round) found five fixes resolved and four partly resolved, with two regressions. Two were ruled to be fixed. First, the guard against a replayed status checks the binding and the joined edge after the drain, not before it: a status of X arriving while a queued summary establishes X → Y passed the earlier guard and bound the row back to X. Second, the driver keeps publishing a lane's delivery state, its controls closed, after its bridge vanishes, until a re-point adopts the kept sends or they are refused, so an ordinary exit shows them refused rather than "May not have arrived". Four were shipped with, as lines on the tracker's custody, exact-read and index rows: a worker registering after `PARK_RESOLVE_MS` gets no fence; the fence refuses Take over of an X resumed elsewhere inside the park window; an X → Z read whose Z diverged falls back for a stale X → Y; and `hasMessages` is a raw match that a torn first row can pass.

## Outcomes & Retrospective

**Built, 2026-12-02.** An app session now follows its terminal session to the engine's background host on engine 2.1.333. This holds for ← and for `/background`. The session stays one row with its app id, its pane and its transcript. Sends typed during the move, or taken but refused `moved` by the old bridge, reach the successor once and in order. Nothing destructive acts on the session in between. `e2e:lane-a` stages a move in M0's recorded order. It proves A1 to A8 and A15 in a running MAWS, a relaunch included, and passed 48/48 on the Mac at `47d961911`. `e2e:remote` holds A10 and passed 35/35. A9 is proven at the renderer and unit levels. A11 to A14 are proven at the probe, index, host and driver levels. The owner's own check, pressing ← in a real terminal session, has not been made yet.

**What M0 changed.** The design was written before anyone had watched the move on disk, and four of M0's answers reshaped it:
- `/background` parks nothing; its terminal exits. Decision Log 10 turned that exit into a handoff, read from the tail row. M0 measured the row landing before the record went in every run, so no grace was needed.
- The fork copies no sidecars, so `earlier` was built rather than left conditional.
- Y's head can push its root row past the head window. The root is now read past the head.
- The stream-json engine refuses `/background`, so the move begins only in a terminal.

The rig is committed under `spikes/protocol-probe/bg-move/` and can be run again. Its runs settled questions in minutes that the design had treated as open forks.

**What the reviews found.** Each milestone came back clean after two to four fix rounds. The xhigh panel over the whole branch still found 34 findings, 9 of them serious enough to fix (Decision Log 11). Most of those 9 were about the order in which separately correct parts meet. Three examples:
- A registry fact that arrives before X's row.
- A status replayed against a record that a queued summary is about to re-point.
- A bridge that leaves with its process while sends wait behind it.

Per-milestone review could not see these, because each milestone's own order was right. The confirming round found two more of the same kind, one of them a regression from the fix wave. The lesson for work of this shape: a design whose correctness rests on the order of events from several sources should get a whole-branch order review before its last milestone, not after it.

**What stays.** Nine groups of rare or display-only edges are rows in the tech-debt tracker, dated 2026-12-02. The `ai-title` carry, idle-job retirement and workflow files were never observed. Other machines' viewers are a ticket of their own (Decision Log 8). `WIRE_MINOR` is 73 over master's 72.
