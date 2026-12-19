# Stored transcript index: a cold open that loads instead of parsing (2026-12-19)

A child of the transcript index, `docs/doperpowers/specs/2026-12-12-transcript-index-design.md` at master `43da9fc79` (the parent; its B-, K-, IX-, S- and U- numbers are cited as they stand there). Ticket 1176, item 1; ticket 951 is its subject (launch CPU and memory with many long sessions). The owner approved stage 1 on 2026-12-19, with the exact check and the privacy posture below (SI-1). This spec's own ids: SB-n for binding rules, SI-n for decisions, SU-n for empirical unknowns.

## Purpose

Since the parent landed, a follow holds an index of its transcript (about a tenth of it) in place of the parsed log, but only in the engine host's memory. Whenever that index is dropped, the next open parses the whole transcript again. That costs 1978 ms for the load scene's 300 MiB session uncontended and 2755 ms at launch, and about 1000 ms to `following` for a 100 MiB session read from disk (load-diag at `3c2f0c465`). With many long sessions, most of a launch's CPU goes to these re-parses. The index is dropped:

| Occasion | Today |
|---|---|
| The app quits and relaunches | The engine host outlives the app, but with no client mawsd empties interest, and every follow is stopped after `FOLLOW_RELEASE_MS`. Each session shown at relaunch is read whole again, behind a tail-first read for its newest window. |
| An engine-host build swap (handover) | `FsService.stop` drops every follow, and the successor reads again. |
| Reboot, or an engine-host crash | Every follow is lost, and each is read again on demand. |
| The budget drops a dormant index (B-11) | The next show reads again. |
| A tab is closed and reopened after the grace | The next show reads again. |

**After this work, a transcript is parsed whole at most once per build.** At the end of a follow's first read, the engine host stores a checkpoint of what the read built. A later cold open of the same transcript, as the same kind of follow, loads that checkpoint and checks the file. It then reads only the bytes appended since, and ends the read as any first read ends. What the person sees is the same history as a fresh read, sooner, and with less of the launch's CPU spent getting it.

**To see it working.** In `e2e:load-diag`, `followRelease`'s eviction cycle drops the 300 MiB session's dormant index and switches back. Today that switch back is a rebuild that reads 300 MiB and parses it. After this work it is a load named as one: it reads the prefix to check it, plus the appended bytes, and parses only the appended bytes. A static session reopened after its follow was let go loads without reading its prefix at all.

## Progress

- [x] (2026-12-19) The owner's ruling on ticket 1176's three questions: stage 1 approved, the exact check, and the privacy posture as proposed (SI-1).
- [ ] Spec review: the architecture, and the buildability of the execution section.
- [ ] M1: the checkpoint, its codec and the restore; the digest; the round trip.
- [ ] M2: the store on disk: format, writes, versions, lifetime.
- [ ] M3: the load path in the service; the absence and change proofs.
- [ ] M4: the measured readings, the author's bars, and the landing (review at high).

## Terms

- **First read:** a follow's read from nothing to the end of the file, ending at the end-of-read step (`ChainFollower.endBackfill` and what follows it: a supplied exit for a gone process, the newest window sent, `following`). As in the parent's Terms otherwise: follow, history follow, event-delivering follow, row, occurrence, index, form, dormant, epoch, oracle.
- **Checkpoint:** a copy of a first read's fold state taken just before its end-of-read step (SB-1), with what is needed to check it against the file.
- **Fold state:** what the resolver and the index hold that a later read of the same bytes depends on: rows, occurrences and their forms, lookups, the resolver's core, the backfill context, and the delivery state that names ids.
- **E:** the checkpoint's end. It is the byte after the last complete line its read consumed. Nothing at or past E is in a checkpoint.
- **Load:** a follow made from a checkpoint. It is the rest of a first read (SB-4).
- **Store:** the directory of checkpoints the engine host keeps under `userData` (SB-11).
- **Role:** which follow made a checkpoint. A *history* checkpoint is made by the quiet follow under `historyKey`; an *events* checkpoint by the session's own event-delivering follow.

## Design

**SI-1. The owner's ruling, 2026-12-19, on ticket 1176's three questions:** stage 1 of a stored index goes ahead (this spec); a file that changed since its checkpoint is checked exactly before a load (§4); and the privacy posture of §7 is as proposed.

### 1. The checkpoint

**SB-1. Taken just before the end-of-read step.** The checkpoint point is on the follower's queue: after the first read's last flush, and immediately before the first call of `endBackfill` in the follow's life, on whichever path makes it (`start`, or `syncHere` for a start whose earlier attempts were interrupted). At that moment every event the file's bytes produced has been delivered to the index. None of the end-of-read decisions has been made: no exit supplied, no window sent, no `following`.

*Why there and not at a later moment:* a holder can exit while MAWS is not running. A checkpoint of a finished read already holds `backfillEnded` and the exit's arming as they stood, so its load would skip the exit it now owes. A contested branch held back at the store would also stay held, since only a re-fold resolves it. Taken before the end, every end-of-read decision is made again by the run that loads it, with that run's answers. *Lost:* storing a finished or sleeping follow's whole state, which an absence leaves wrong in both of those ways; and storing at release or stop, which adds live events and service events to what a load would replay.

**SB-2. Refusals.** No checkpoint is taken when, at the checkpoint point:
- the resolver holds a branch back (`FollowerCore.held`);
- a holder decision or a reload is owed (`exitOwed`, `owedReload`);
- the read was interrupted (`FollowerCore.interrupted`);
- an oversized line is deferred (`deferredLine` set);
- any reload has reconciled in this follow's life (the epoch moved);
- the index holds a lost occurrence;
- the index holds any occurrence the service appended rather than the file produced (K-17: workflow progress through `Follow.deliver`);
- the follow has no index (IX-18's indexless fallback), or runs under the shadow switch or as the test oracle;
- the follow is a tail-first read's (`startAt` > 0), or an agent's (§9);
- E is under `STORE_MIN_BYTES` (SI-3).

Each refusal is counted by its reason (§8). A stored checkpoint for the same key is deleted when the refusal is a reconciled reload, a lost occurrence or an interrupted read, since the file it describes has changed; any other refusal leaves it, since a load checks the file before using it. *Why:* each of these is state that a reading of the bytes alone does not reproduce. Either an absent process could leave it wrong (held, owed), or it is a reconciliation against an earlier reading (a reload, a lost occurrence), or it is not from the file at all. Storing it would make a temporary deviation permanent. A follow that later reloads or loses an occurrence deletes its transcript's checkpoint for the same reason (SB-10).

**SB-3. What a checkpoint holds.** All fold state, as plain data:
- the index's columns, arenas and pools (`TranscriptIndex`), and the form codec's shapes, places and strings (`FormCodec`);
- the lookups' notes (`HistoryLookups`), either stored or rebuilt on load by replaying the occurrences' placement fields in order (the executor's choice; the round trip proves it);
- the rows, as uuid keys, the row table with offsets, lengths and fingerprints, the string arena and the times, kept as one numbering, since the follower and the index share it (`UuidKeys`, M2b);
- the resolver's core (`FollowerCore`: chain, `onChain`, leaf, emitted, rewind, groups, facts, `continued`, `diverged`, `skippedLines`, `gap`, the inode), with its read offset set to E and no partial line;
- the backfill context (`BackfillContext`, its maps and sets, a held ring record, words waiting for a turn, held approvals, the open round, pending agents, arrivals);
- the delivery state that names ids (`deliveryCounts`, `manyDeliveries`, `deliveries`, `startedDelivered`).

It holds no closure, timer, promise, pin, page-cache entry, client hold, log line, counter, or anything decided at or after the end-of-read step. The injected functions (`reader`, `holders`, `pinned`, `isOwnRecord`, `runs`, the subagent lookup, `keepRecord`) are supplied again by the loading follow, as for any new follow.

**SB-3a. Only bytes that were written.** The arenas are allocated unsafe (`ByteWriter`) and grown by doubling, so each section is written only up to its used length. A checkpoint never carries a byte the fold did not write. *Why:* the unused tail of an unsafe allocation can hold other memory of the engine host process.

### 2. A load is the rest of a first read

**SB-4.** A load makes a follow whose resolver, index and delivery state are the checkpoint's. Its first read then goes on as follows:
1. Check the file (§4). Until the check passes, the follow is in `backfilling` and publishes nothing: no answer, no event, no state but `backfilling`. Requests get B-12's not-ready answers, as during any first read.
2. Read [E, size) through the restored resolver, delivering to the index as any first read does. This run's outside answers are used: holders, ownership, the subagent sidecars and the agent listing caught up first. Pending agents are asked again where the mapping asks them, at their result and notification rows; nothing polls them eagerly.
3. Take a fresh checkpoint (SB-1, SB-2) when E moved.
4. Run the end-of-read step: the exit decided now, the newest window placed and sent once before `following` (K-19, B-13), and the workflows synced as after any first read.

For an event-delivering follow, a restored prefix has no first-window pin. Its window's rows in the prefix are read when the window is placed, by the path a first read refused a pin already takes (the parent's §5, IX-30).

**What differs from a fresh first read, and nothing else.** The prefix keeps the outside answers of the read that stored it. An example is a row marked MAWS's own while MAWS's engine was live, which a re-read after that engine exited would not mark. The parent already accepts that a fold carries the answers of its moment (K-5, IX-3); today's release-and-read-again shows a second fold, and a load shows the first. Everything from E on is this run's. The round trip (Acceptance 1) holds a load to a fresh first read given the same outside answers.

**SI-2. Tail-first beside a load.** Today a cold open of a session nothing follows starts a tail-first read and gives it a head start before the full read (`takesTail`, `TAIL_HEAD_START_MS`). With a checkpoint:
- **The fast path will accept it** (§4, decided by one stat against the store's in-memory catalog): no tail is read, and the load starts at once. It is expected to answer before a tail would, and a head start would only delay it.
- **The file changed**, so the prefix must be checked: the tail runs as today and serves the newest window, and the load starts after the head start.

*Lost:* always running the tail, which delays the fast path by its head start for a read it does not need. Also lost: never running it, which leaves the newest window waiting on a prefix check of a long file.

### 3. Identity and version

**SB-5. Key.** A checkpoint belongs to: the transcript's real path; the session id; the agent id and parent tool-use id (null in stage 1, but kept in the key's form, since events embed them); and the role. The file's name is a digest of the key, so no path or id appears in a name. A load requires all five to match. *Why the role:* the two roles' folds are not yet proven interchangeable. A checkpoint made by one and loaded by the other is stage 3's, with its own proof (§9).

**SB-6. Version: fail closed.** A checkpoint records the store's format version and the engine host's build identity. It loads only when both equal the running engine host's. An engine host that cannot name its build identity reads and writes no checkpoint. *Why:* a form decodes against a row's bytes by the mapping of the build that encoded it (B-1, B-2), so a checkpoint from another build could rebuild events that build would not produce. The cost is that every update invalidates every checkpoint. Each update's first launch then reads as today, and every other occasion in Purpose loads.

**SB-6a. The build identity covers the code.** The identity is `buildIdOf` of the engine host's entry (`supervisor-files.ts`; reported in the supervisor's status, `detached.ts`), which hashes the entry file alone. M2 proves that every module a checkpoint's meaning depends on is inside what that hash covers: the fold's producers and readers, the codecs, the mapping, the injected service logic, and the defines. Where the engine host's build emits other files, or requires an external package on that path, the identity is widened to hash them too, and a test holds it there in the pattern of `src/engine-host/bundle-guard.test.ts`. *Lost, for now:* a hash of only the fold's resolved build inputs, so that an update not touching how transcripts are read keeps the store. It must cover every producer and reader to be safe, and stage 3 takes it up (§9).

### 4. Checking the file before anything is published

The owner's ruling (SI-1): exact. A loaded follow shows what a fresh read of the file would show, apart from §2's first-fold answers.

**SB-7. The prefix digest.** While a first read consumes the file, it computes a digest over every byte of [0, E). That covers every line, uuid-less ones and their line ends included. The checkpoint records the digest with E. *Why every byte:* the rows' fingerprints (B-8) cover only rows. An edit of equal length to a line without a uuid (a rewind marker, a `continued-in` row), or to a line whose uuid repeats an earlier one, changes the fold without changing any row. The digest is computed incrementally as lines are sealed, so no byte is read twice. It is at least 64 bits; SU-1 chooses the function.

**SB-8. The fast path.** The checkpoint records the file's device, inode, birth time, size, modification time and change time as a stat on the read's last pass saw them. If a stat at load matches all six, the file has not been written since. The load then skips the prefix check and reads [E, size), which is the partial line at most. *Why these six:* the inode with the birth time guards against inode reuse after a delete. The change time moves on any write and no user-level tool can set it back. The modification time and the size catch the ordinary append.

**SB-9. The exact check.** Otherwise, when the identity matches (device, inode, birth time) and the size is at least E: read [0, E), compute the digest, and compare it before step 2 of SB-4. Then:
- **Match:** go on.
- **Mismatch, another identity, or a size below E:** delete the checkpoint and read the file from nothing, as a cold open does today.

The check's bytes are counted as the follow's bytes read, and its time is reported apart (§8).

**SB-10. Never mixed.** A stored checkpoint and a new reading are never combined. A load that fails its check starts from nothing, in the same follow, before anything is published. These follows also delete their key's checkpoint and never load one: a follow that reloads after a load (§7 of the parent) or loses an occurrence; a follow read again (IX-18), restarted afresh (IX-35), or stopped as `FOLLOW_RECOVERED`. B-8 keeps checking every row a page reads, as for any follow.

### 5. The store

**SB-11. Where.** `<userData>/engine-host/index/`, beside the engine host's `state/` and `journal/` directories (it learns `userData` from `MAWS_USER_DATA`, `engine-host/index.ts`). Never beside the transcript (C4; D-12: MAWS keeps only an index). It is on the machine whose engine host follows the transcript; for a session on another machine, that is the transcript's own machine (lane B). The directory is mode 0700, every file 0600, and the directory is excluded from Time Machine (`excludeFromBackup`, `src/shared/fs/backup-exclusion.ts`, called once when the directory is made). Nothing in it is synced, served by the endpoint, or named in a log line.

**SB-12. Format.** One file per key:
- a fixed magic;
- the format version;
- a header (the key, the build identity, the six stat fields, E, the digest, the app session id it was read for, counts, and a section table);
- the sections, each only its used bytes (SB-3a);
- a trailing checksum over everything before it.

A file whose checksum, magic, versions or section bounds fail is deleted and never read further. *Why a checksum of its own:* the atomic rename makes a torn write rare, but a store read across a crash, a full disk or a bad sector must fail closed.

**SB-13. Writes.**
- **The copy.** The checkpoint is encoded into its buffers on the follower's queue, at the checkpoint point, so no later task can move the state under it. Its cost is part of the first read's and is measured (SU-2).
- **The write** runs off the queue: a temp file in the store, fsync, then rename. This is a binary variant of `atomicWriteFile`, which takes strings only today. The store's writes run one at a time.
- **A newer checkpoint** for a key replaces a pending one. A checkpoint whose E equals the stored one is not written again. *Advisory:* also skip a rewrite that moved E by little; the write cost decides how much is little.
- **A pending write is cancelled**, and its temp file removed, when its key is purged (SB-15) or the engine host stops; a stop gets a short bound before the cancel. *Why:* a forgotten session must not be written back by a write that was already under way.

**SI-3. Defaults.** These are tunable values, each one line in the code:
- `STORE_MIN_BYTES` = 4 MiB: E below this stores nothing, since such a read takes milliseconds;
- `STORE_CAP_BYTES` = 2 GiB: the directory's total, least recently used out first, where use is a load or a write;
- `STORE_FREE_FLOOR_BYTES` = 5 GiB: no write while the volume has less free, read by `statfs`.

A file the cap pushes out is deleted, which is counted.

### 6. Lifetime

**SB-14. A checkpoint is deleted when:**
- a load finds its transcript gone or replaced, or a mismatch (SB-9);
- the fs service notices its transcript left the listing (`FsService.forget`);
- the sweep finds its transcript gone or replaced, its version stale, or the file unreadable;
- its session is forgotten (SB-15);
- the cap pushes it out (SI-3);
- SB-2 or SB-10 asks for it.

**SB-14a. The sweep** runs in the engine host's fs service: once after the service's first listing at start, then every 24 h on an unref'd timer while the engine host runs. It also removes temp files left by a crash. A parked or stopped engine host sweeps at its next start. This bounds how long a checkpoint outlives its transcript, as the owner ruled: at once when the service notices, and a day at most while MAWS runs.

**SB-15. Purge on forget.** `session.forget` (the engine host's erase behind "delete conversation", `engine-host/ipc.ts`) deletes every checkpoint whose header names that app session id, and cancels their pending writes. This happens before `session.forgotten` is emitted, beside the state file and the journal it already erases.

### 7. Privacy: what the store holds (the owner's ruling, 2026-12-19, SI-1)

A checkpoint holds offsets, lengths, fingerprints, the digest and structure. It also holds fragments derived from the transcript's content:
- the literal part of the forms (about 7% of an index in the load scene): words from held records, subagent metadata such as an agent's full prompt, notices;
- the string pools: kinds, tool names and ids, keys, short strings;
- the backfill context: a held record, words waiting for a turn, held approvals.

It covers any session transcript MAWS reads, terminal-only sessions included. The transcripts themselves are plain text on the same disk; the store is a second copy of fragments of them.

The owner approved this posture as proposed:
- terminal-only sessions are stored too;
- a checkpoint is deleted when its transcript goes, at once when the service notices and within a day while MAWS runs (longer only when MAWS is not running when Claude Code removes an old transcript);
- it is purged when its session is forgotten;
- it is excluded from Time Machine;
- it never leaves the machine.

A change to any of these goes back to the owner. MAWS's journal (X8) is no precedent for this store: the journal records only MAWS's own launches, and prunes them.

### 8. Diagnostics

Each load is counted and listed under the parent's `wakes` line field as kind `load`, with its role, its cause (`fast` or `checked`), and separate figures for:
- the check's milliseconds and bytes;
- the suffix's milliseconds and bytes;
- the time from the request to the first window placed.

These are also counted:
- each refusal, by its SB-2 reason;
- each mismatch, by what failed (identity, size, digest);
- each write, with its encode milliseconds on the queue, its write milliseconds off it, and its bytes;
- each deletion, by its SB-14 cause;
- the store's total bytes.

As in the parent (B-17), a session is named only by its probe tag, never by an id or a path.

### 9. Scope: what this does not touch

- **No wire change.** The store is internal to the engine host. `WIRE_MINOR`, `fs.*` and `session.*` keep their schemas, and what a follow sends is the parent's B-13.
- **Not agents' transcripts, nor tail-first follows** (SB-2). An agent's follow is keyed by more than the path (SB-5) and is left for later.
- **Stage 2, not built here:** lowering `INDEX_BUDGET_BYTES` on a measured reading, since an eviction then costs a load; then, if a measured switch back stays without a loading state, keeping dormant indexes on disk rather than in memory.
- **Stage 3, not built here:**
  - a checkpoint made by one role loaded by the other, so that a resume's finished event-follow read serves the history follow after it (ticket 1176 item 2, the finished-read case);
  - the fold-input version in place of the build identity (SB-6a).

  A resume during an unfinished read is item 2's own work: a cut at the read's next safe flush, handed to the successor in memory. Ticket 777's seam rule (S1) is wanted for the separate race recorded on ticket 1176.
- **Not the encoder's cost** (ticket 1176 item 3), which stays the cost of each transcript's one parse per build.
- **U-6** (the parent) no longer bears on correctness here, since the check is exact. Its finding could only argue for relaxing SB-9, which goes back to the owner.

### Architectural notes and pitfalls (advisory)

- **The checkpoint point exists twice in the code.** `start` calls `endBackfill` after `sync(true)`, and `syncHere` calls it for a start whose attempts were all interrupted. A hook called just before `endBackfill` takes the point on both paths.
- **E is not `core.offset`.** `consume` advances the offset past a partial line it keeps in `partial`. E is that offset minus the partial's length, and the restored core starts at E with no partial. The digest must stop at E too, so it is updated with sealed lines, not with raw chunks.
- **The numbering is shared.** The follower and the index share one `UuidKeys` (M2b). Restore the keys first, then the rows and the index that refer to them by number.
- **The service's per-follow workflow state** (`FollowEntry.workflows`, `workflowIds`) is empty at the checkpoint point, since `syncWorkflows` waits on `started`. That is why SB-2 refuses any service-appended occurrence rather than storing those maps. If that ordering ever changes, the refusal catches it.
- **`FileReader.stat` answers the inode and size only** (`FsFileReader`, from `fstat` on the opened handle). The fast path needs the device, birth time, modification and change times from the same `fstat`, so the reader's stat is widened, not paired with a second stat that could see another file.
- **The shadow switch** compares a follow's index with its own log. A loaded follow has no log for its prefix, so it never runs under the switch. Tests compare a load with a separate fresh oracle follow instead.
- **The sweep and the purge touch files that a pending write may still rename into place.** Serialise them on the store's one write queue.

### Empirical unknowns

- **SU-1. Which digest, and what it adds to a first read.** *Move (M1):* a bench on unit:darwin in the pattern of `tail-first-bench.test.ts`. It runs the first read of the generated 300 MiB transcript with the digest off and with each candidate, in one job, and prints each ratio of medians without asserting on it. The candidates are incremental `node:crypto` hashes (sha256, sha1, md5) and `zlib.crc32`, for reference only, since it is 32 bits. *Bar, read by the spec's author at M1:* the digest adds at most 3% to the first read's median. The strongest candidate under the bar is chosen, at least 64 bits. If none is under it, the author decides with the figures, for example a candidate at its measured cost, or hashing sealed lines on a worker thread.
- **SU-2. What a load and a write cost.** The estimate for loading the 300 MiB session's index of about 30 MiB is 50 to 100 ms, but that is a hypothesis about hydration alone. An uncached first window's rows took 32 to 81 ms in IX-25, and launch contention multiplied the tail's read in IX-32. *Move:* a bench at M1 (hydration and encode, unit:darwin, printed without verdict), then M4's measured readings, each separately (Acceptance 5). The author sets the bars at the reading, as U-2 was set in the parent.

## Acceptance & Verification

1. **A load equals a fresh first read.** A differential suite over the parent's fixtures and its generator works as follows:
   - each transcript is cut at many points; at each, it is read to the cut, checkpointed, encoded and decoded, and appended to;
   - the result is loaded and read to the end;
   - every answer (newest window, the page before a cursor, `seek`, the seam, cron history, an agent's slice, bounded pages) and every sent event, batch and state is compared with a fresh first read of the whole file given the same outside answers.

   It runs with `pnpm test src/engine-host/fs/index-store-differential.test.ts` (the file's name is advisory) and fails on any difference.
2. **Absence is decided again, never replayed.** Unit tests show:
   - a holder that exited while no follow existed gets its exit supplied by the load, as a fresh read supplies it;
   - a checkpoint is never written for a held branch, an owed holder call or reload, an interrupted read, a deferred line, a reconciled reload, a lost occurrence, a service-appended occurrence, an indexless or shadowed follow, a tail or agent follow, or a transcript under the minimum, and each refusal is counted by its reason;
   - a load refused its file by SB-9 publishes nothing before it reads from nothing.
3. **Changes fail closed.** Unit tests cover each of these: an unchanged file (fast path, no prefix bytes read, and no tail-first read for it); a grown file (checked, then the suffix); a replaced file; a shrunk file; inode reuse with a new birth time; an equal-length edit of a uuid-less line; an equal-length edit of a line whose uuid repeats; a torn or truncated store file; a wrong magic, format version or build identity. In each, the load either reads from nothing or loads only after the digest matched, and every answer then equals a fresh read of the file as it stands.
4. **The store keeps its bounds.** Unit tests show:
   - files are 0600 in a 0700 directory marked excluded from backups, and only used bytes are written (a section allocated larger carries none of its tail);
   - `session.forget` removes the session's checkpoints and cancels a pending write, whose temp file never becomes a checkpoint;
   - a transcript leaving the listing removes its checkpoints;
   - the sweep removes gone, replaced, stale and unreadable entries and orphan temp files;
   - the cap pushes out the least recently used;
   - no write happens under the free-space floor;
   - an engine host without a build identity reads and writes nothing;
   - the build identity changes when any module on the checkpoint's path changes (SB-6a).
5. **Measured (M4, through CI-opt's queue on the measured lane).** In `e2e:load-diag`:
   - `followRelease`'s eviction cycle is served by a load of kind `load`, cause `checked`, which parses only the appended bytes;
   - a static session's reopen after its follow was let go is a load with cause `fast` that reads no prefix bytes;
   - the run reports separately the load, the check, the suffix and the first usable window for each.

   A launch over a populated store is read against a launch with the store switched off, for the engine host's CPU from launch to each shown session's `following`. The switch exists only under `MAWS_E2E=1`, in the pattern of `followReleaseMsOf`, and is never a setting. The write's encode and write costs are reported too. The spec's author sets the bars at the reading and records them here with the figures.
6. **No regression.** The parent's suites stay green (the index differentials, dormancy, first window, reloads, release switch), as do class 1a (`static,unit,probes`), `e2e:desk-web`, the e2e groups the gate's spec-import coverage names for the changed files, and `unit:darwin` for the benches.

**Verification call (the one entry at authoring):**
- One independent spec review by `doperpowers:adversarial-reviewer` of the architecture, and one by the same agent of the execution section's buildability, in the same round.
- `doperpowers:review-code` at **high** on the whole branch before its landing. It is a new on-disk format, and a defect could show a person wrong history across restarts.
- Execution goes to a `doperpowers:plan-executor`.

## Execution

### Constraints on every milestone

- The parent's binding rules hold unchanged except where this spec amends them: B-7's "nothing is written in MAWS's own store" is amended for checkpoints by SB-11 to SB-15. That holds B-13 in particular (what a follow sends), B-12 (no new shapes), B-8 (every row read is checked), and IX-14 (holder calls in order).
- Gates run through `scripts/ci-gate.sh`: class 1a for every head, `unit:darwin` for the benches, `e2e:desk-web`, and for M3 the e2e groups the gate's spec-import coverage names. Measured groups run only through CI-opt's queue, on a head the spec's author confirms.
- Nothing in the repo names a path, a person, a machine, or a figure from anyone's own disk. The store's tests use temporary directories.

### Sequencing

M1 and M2 are independent: M2 treats a checkpoint's sections as opaque bytes. M3 needs both, and M4 needs M3.

### M1: the checkpoint, the codec, the restore and the digest

**Goal.** Take a checkpoint at SB-1's point with SB-2's refusals, encode and decode it, and restore a `ChainFollower` with its `TranscriptIndex`, lookups and delivery state from it. A restored follow goes on reading as SB-4 says. The digest is computed during the first read (SB-7), and SU-1's bench chooses it. Proves Acceptance 1 and the refusal half of 2, all in memory with no disk. SU-2's hydration and encode bench prints its figures.

**Produces:**
- `FoldCheckpoint`: the decoded, in-memory checkpoint that a restore reads;
- `ChainFollowerOptions.checkpoint`: told at the checkpoint point, on the queue, with either the encoded sections (SB-13's copy, taken before the queue moves on) and E's stat fields and digest, or a refusal reason;
- `FileReader.stat` widened to the six fields of SB-8, from one `fstat`;
- `ChainFollowerOptions.resume` and the matching option for the index: restore from a `FoldCheckpoint`;
- `encodeCheckpoint` / `decodeCheckpoint`: SB-12's sections, without the file's header and trailer;
- `PrefixDigest`: the chosen function, with E and the value.

**Scope:** no file, no service wiring.

### M2: the store

**Goal.** `IndexStore` keeps checkpoints on disk as SB-11 to SB-15 and SI-3 say:
- the directory and its modes, and the Time Machine exclusion;
- SB-12's file with its header and trailer, and the binary atomic write;
- the one write queue, with cancellation;
- the in-memory catalog of headers, which SI-2's synchronous decision reads;
- the cap, the floor and the sweep;
- deletion by key and purge by app session id.

The build identity is proved to cover the checkpoint's code, and widened where it does not (SB-6a). Proves Acceptance 4, except the service's own triggers, which M3 wires.

**Produces:**
- `StoreKey`: SB-5's five parts and its digest;
- `IndexStore`: `lookup(key)` gives the catalog's header or null, `read(key)` the sections or null after deleting a bad file, `put(key, header, sections)`, `remove(key, cause)`, `purgeAppSession(appSessionId)`, `sweep(exists)` and `stop()`;
- `StoreHeader`: SB-12's header fields.

**Scope:** no follow; the sections are opaque.

### M3: the load path

**Goal.** Wire the service so that:
- the session's history follow and its event-delivering follow consult the store before their first read (in `quietFollow` and `followSession`, which are already asynchronous before `newFollow`);
- a load takes the fast path or the exact check (SB-8, SB-9), and SI-2 decides the tail;
- checkpoints are written at SB-1's point;
- SB-10's follows delete and never load;
- `FsService.forget` and the sweep's start and timer are wired (SB-14, SB-14a), and `session.forget` purges (SB-15);
- §8's diagnostics are counted;
- the `MAWS_E2E=1` switch turns the store off.

Proves Acceptance 2's absence half, 3, the service's part of 4, and 6.

**Consumes:** M1's options and codec, and M2's `IndexStore`.

**Scope:** session transcripts only; no wire change.

### M4: measured, then landing

**Goal.** Acceptance 5's readings on the measured lane, with bars the spec's author sets at the reading. If a bar is missed, the author decides, as with the parent's U-2. Then the whole-branch review at high, the retrospective, and the landing. The scene needs a static session reopened after its follow was let go, and a second launch over the same `userData`. Where the load scene has neither, M4 adds it to `e2e/support/load-diag.ts` and `load-scene.ts`, outside every compared window, as the scene's other diagnostics are.

## Outcomes & Retrospective

Pending.
