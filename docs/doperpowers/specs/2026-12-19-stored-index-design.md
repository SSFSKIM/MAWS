# Stored transcript index: a cold open that loads instead of parsing (2026-12-19)

A child of the transcript index, `docs/doperpowers/specs/2026-12-12-transcript-index-design.md` at master `43da9fc79` (the parent; its B-, K-, IX-, S- and U- numbers are cited as they stand there). This is ticket 1176, item 1; ticket 951 is its subject: launch CPU and memory with many long sessions. The owner approved stage 1 on 2026-12-19, with the exact check and the privacy posture below (SI-1). This spec's own ids are SB-n for binding rules, SI-n for decisions and SU-n for empirical unknowns. Five of the binding rules are the commit boundaries (SB-16 to SB-20), which every other rule applies.

## Purpose

Since the parent landed, a follow holds an index of its transcript (about a tenth of it) in place of the parsed log, but only in the engine host's memory. Whenever that index is dropped, the next open parses the whole transcript again. For the load scene's 300 MiB session that costs 1978 ms uncontended and 2755 ms at launch. For a 100 MiB session read from disk it costs about 1000 ms to `following` (load-diag at `3c2f0c465`). With many long sessions, launch CPU is mostly these re-parses. The index is dropped on these occasions:

| Occasion | Today |
|---|---|
| The app quits and relaunches | The engine host outlives the app. But with no client, mawsd empties interest, and every follow is stopped after `FOLLOW_RELEASE_MS`. Each session shown at relaunch is read whole again, behind a tail-first read for its newest window. |
| An engine-host build swap (handover) | Every follow goes with the old process, and the successor reads again. |
| A reboot or an engine-host crash | Every follow is lost, and each is read again on demand. |
| The budget drops a dormant index (B-11) | The next show reads again. |
| A tab is closed and reopened after the grace | The next show reads again. |

**After this work, a transcript is parsed whole at most once per build.** At the end of a clean first read, the engine host stores a checkpoint of what the read built. A later cold open of the same transcript, as the same kind of follow, loads that checkpoint. It checks the file, reads only the bytes appended since, and ends the read as any first read ends. The person sees the same history as a fresh read would give, sooner, and the launch spends less CPU getting it.

**To see it working.** In `e2e:load-diag`, a session's dormant index is dropped after bytes were appended to its transcript, and then the session is switched back to. Today that switch back is a rebuild that reads and parses 300 MiB. After this work it is a load, and it is named as one: it reads the prefix to check it, then parses only the appended bytes. A static session reopened after its follow was let go loads without checking its prefix, reading it forward or starting a tail read.

## Progress

- [x] (2026-12-19) The owner's ruling on ticket 1176's three questions: stage 1 approved, the exact check, and the privacy posture as proposed (SI-1).
- [ ] Spec review: the architecture, and the buildability of the execution section.
- [ ] M1: the checkpoint, its codec and the restore; the digest; the round trip.
- [ ] M2: the store on disk: format, writes, the fence, versions, lifetime.
- [ ] M3: the load path in the service; the absence, race and change proofs.
- [ ] M4: the measured readings, the author's bars, and the landing (review at high).

## Terms

- **First read:** a follow's read from nothing to the end of the file. It ends at the end-of-read step: `ChainFollower.endBackfill` and what follows it, which is a supplied exit for a gone process, the newest window sent, and `following`. Otherwise the terms are as in the parent: follow, history follow, event-delivering follow, row, occurrence, index, form, dormant, epoch, oracle.
- **Checkpoint:** a copy of a clean first read's fold state, taken inside the end-of-read step's once-only guard, before any of its decisions (SB-1, SB-16). It carries what is needed to check it against the file.
- **Fold state:** what the resolver and the index hold that a later read of the same bytes depends on: rows, occurrences and their forms, lookups, the resolver's core, the backfill context, and the delivery state that names ids.
- **E:** the checkpoint's end, the byte after the last complete line its read consumed. Nothing at or past E is in a checkpoint.
- **Candidate:** a follow restored from a checkpoint, before it is committed (SB-18). Nothing outside it can see it.
- **Load:** a candidate that passed its check and was committed. It is the rest of a first read (SB-4).
- **Store:** the directory of checkpoints the engine host keeps under `userData` (SB-11).
- **Role:** which follow made a checkpoint. A *history* checkpoint is made by the quiet follow under `historyKey`. An *events* checkpoint is made by the session's own event-delivering follow.
- **Generation:** the store's counter for one transcript key and app session, kept in memory and moved by a forget, a rebind or a shutdown (SB-17).

## Design

**SI-1. The owner's ruling of 2026-12-19, on ticket 1176's three questions:**
- stage 1 of a stored index goes ahead (this spec);
- a file that changed since its checkpoint is checked exactly before a load (§4);
- the privacy posture of §7 is as proposed.

### 0. Commit boundaries

Every way this design can go wrong, once its parts meet failures and races, is one of four mistakes:
- storing a fold that a failure left partial;
- writing a file after the session it belongs to was forgotten;
- showing a candidate that drifted from the file;
- reading a file that was half replaced.

Five invariants close them, and the sections below apply them.

**SB-16. Clean pass.** A checkpoint is taken only from a first read that finished in one clean pass. The decision is made inside `endBackfill`'s once-only guard (`if (this.backfillEnded || this.stopped) return`), before `supplyExit`, so it is made once, on whichever path ends the read: `start`, `syncHere` and `refoldHere` all call it. The follow's fold is disqualified for the rest of its life, and takes no checkpoint, once any of these has happened in it:
- a task threw;
- a read came back short, empty or interrupted (`readForward` answering false, `core.interrupted`, or a sync outcome other than `complete`);
- a reload reconciled (the epoch moved);
- a re-fold ran;
- the resolver held a branch;
- a holder call or a reload was owed.

*Why:* a failure with partial progress can leave the fold in a state no clean read produces. One example: a branch installs its new leaf and its row before it awaits an ancestor's re-read (`FollowerCore` around its leaf change). If that read throws, the uuid stays in `rows`, and a later poke skips the line as already read. The flags at the end of the read need not show it. So the rule is the follow's whole history, not its flags at the end.

**SB-17. Producer fence.** Every write carries the generation of its transcript key and app session, fixed when the read that produced it began and checked again on the store's queue immediately before the rename. A forget (`session.forget`, or `FsService.forget` when the transcript leaves the listing), a rebind of the transcript to another app session, and the store's stop each move the generation first. A put under an older generation is refused and its temp file removed. A purge moves the generation, then removes the key's files and temp files on the same queue, so a write that passed its check before the purge has renamed before the purge removes it. On reuse, the checkpoint's owning app session (in its header) must be the loading follow's; otherwise the checkpoint is deleted and the transcript read from nothing. *Why:* a follow is not stopped by `FsService.forget`, and its read can finish after a purge. Without the fence, that read's write would recreate the private fragments the purge removed. A rebind moves a transcript from one app session to another, so without the owner check, forgetting the second session would miss the first session's checkpoint. *Precedent:* the observed-facts store fences its recovery against a forget the same way (`observed-facts.ts`).

**SB-18. Private candidate.** A load is built and checked out of sight, then committed in one step:
1. **Restore.** The candidate is restored from the checkpoint. It is in no service map: no request, poke, watcher, reconciler or workflow writer can find it. A request for the session waits on its start as on any starting follow (`ensureFollow`'s `starting`). It gets B-12's not-ready answer once `SNAPSHOT_WAIT_MS` has passed in all, as during any first read.
2. **Capture.**
   - A stat S₀ is taken, and the candidate checks the prefix [0, E) (§4).
   - It reads [E, S₀.size) through the restored resolver, delivering to its own index.
   - A stat S₁ is taken, and the candidate reads on to S₁.size, the last size it saw.
3. **Drift.** The capture has drifted when any stat during it shows another device, inode or birth time, or a size smaller than any size seen before, or when any read comes back short. Growth on the same file is not drift: it is an append, and the capture reads it. A drifted candidate falls back cold, and so does a mismatched check.
4. **Fall back cold.** The candidate is discarded and the same start reads the file from nothing, exactly as today. A candidate is never reconciled against the file.
5. **Commit.** Only a candidate that matched its check and did not drift is committed. It enters the service map in one synchronous step, and from then on it is an ordinary follow in `backfilling`. Bytes appended after the capture are read by its ordinary syncs. Its end-of-read step runs after the commit (SB-4). Workflow writers see the entry only after the commit, so a fallback loses nothing, because nothing was shown.

*Why growth is not drift:* mawsd keeps sessions running across a relaunch, so a transcript that is still being written while its candidate checks it is the common case the store exists for. A rule that read such a transcript cold would defeat the store.

*What the exact check covers:* the check the owner ruled (SI-1) binds the stored prefix [0, E) against the file as it is read now. Across the capture's short window, a file that only grew under the same inode and birth time is taken to be appended to. This is the same assumption the live follow makes between any two of its reads (the parent's §7, K-3). A replacement (`FsFileReader.read` answers no bytes for another inode) and a shrink both count as drift.

*The residual, accepted:* a rewrite in place under the same inode, landing during the check window, is not detected. That is the same exposure a live follow carries between any two reads, accepted there and accepted here for the same reason.

*Why private:* keeping the candidate private is what makes a fallback free. the watcher and the reconciler sync and deliver workflow progress to entries in the map, outside the follower's queue, so a candidate in the map would have taken progress it then lost.

**SB-19. One snapshot per read.** The store answers a read with one file's bytes: its header and its sections, verified together by its trailing checksum. If the file was replaced since the catalog saw it, the store answers a miss. The catalog's header (`lookup`) is a hint for SI-2's decision only, never what a load uses. *Why:* a rename can land between reading a header and reading sections, and a header from one generation with sections from another would load a checkpoint that never existed.

**SB-20. Exclusion confirmed before any write.** Each time the store opens, it confirms that its directory is excluded from Time Machine, reading the mark back and setting it if absent. It does this before writing anything, temp files included (they live in the directory). If confirming fails or times out (`excludeFromBackup` runs `osascript` and can do either), the store writes nothing for the rest of that engine host's life. It logs this once and counts it; loads and deletions go on. On a platform without Time Machine there is nothing to confirm. *Why:* marking the directory only when it is made leaves it unmarked for good if the mark fails, or if a crash falls between `mkdir` and the mark.

### 1. The checkpoint

**SB-1. Where it is taken.** The checkpoint is taken on the follower's queue, inside `endBackfill`'s once-only guard and before `supplyExit` (SB-16). At that point the first read's last flush is done. Every event the file's bytes produced has been delivered to the index, and no end-of-read decision has been made: no exit supplied, no window sent, no `following`. The decision is in one place for all three paths that end a first read (`start`, `syncHere`, `refoldHere`). A re-fold disqualifies the fold under SB-16 anyway, so a `refoldHere` end takes no checkpoint.

*Why there and not later:* a holder can exit while MAWS is not running. A checkpoint of a finished read already holds `backfillEnded` and the exit's arming as they stood, so its load would skip the exit it now owes. A contested branch held back when the checkpoint was stored would stay held too, since only a re-fold resolves it. A checkpoint taken before the end leaves every end-of-read decision to the run that loads it, made with that run's answers. *Lost:* storing a finished or sleeping follow's whole state, which an absence leaves wrong in both of those ways. Also lost: storing at release or at stop, which adds live events and service events to what a load would replay.

**SB-2. Other refusals.** Besides SB-16's disqualifiers, no checkpoint is taken when, at that point:
- an oversized line is deferred (`deferredLine` set);
- the index holds a lost occurrence;
- the index holds any occurrence the service appended rather than the file produced (K-17: workflow progress through `Follow.deliver`);
- the follow has no index (IX-18's indexless fallback), runs under the shadow switch, or is the test oracle;
- the follow is a tail-first read's (`startAt` > 0) or an agent's (§9);
- E is under `STORE_MIN_BYTES` (SI-3).

Each refusal and each disqualification is counted by its reason (§8). A stored checkpoint for the same key is deleted when the reason says the file has changed: a reconciled reload, a lost occurrence, or a short or interrupted read. Any other reason leaves it in place, since a load checks the file before using it. *Why:* each of these is state that a reading of the bytes alone does not reproduce, and storing it would make a temporary deviation permanent.

**SB-3. What a checkpoint holds.** All fold state, as plain data:
- the index's columns, arenas and pools (`TranscriptIndex`), and the form codec's shapes, places and strings (`FormCodec`);
- the lookups' notes (`HistoryLookups`). The executor chooses whether to store them or to rebuild them on load by replaying the occurrences' placement fields in order; the round trip proves either;
- the rows: the uuid keys, the row table with offsets, lengths and fingerprints, the string arena and the times. They are kept as one numbering, because the follower and the index share it (`UuidKeys`, M2b);
- the resolver's core (`FollowerCore`): chain, `onChain`, leaf, emitted, rewind, groups, facts, `continued`, `diverged`, `skippedLines`, `gap` and the inode, with its read offset set to E and no partial line;
- the backfill context (`BackfillContext`): its maps and sets, a held ring record, words waiting for a turn, held approvals, the open round, pending agents, arrivals;
- the delivery state that names ids: `deliveryCounts`, `manyDeliveries`, `deliveries`, `startedDelivered`.

It holds no closure, timer, promise, pin, page-cache entry, client hold, log line or counter, and nothing decided in the end-of-read step or after it. The loading follow supplies the injected functions again, as for any new follow: `reader`, `holders`, `pinned`, `isOwnRecord`, `runs`, the subagent lookup and `keepRecord`.

**SB-3a. Only bytes that were written.** The arenas are allocated unsafe (`ByteWriter`) and grown by doubling, so each section is written only up to its used length. A checkpoint never carries a byte the fold did not write. *Why:* the unused tail of an unsafe allocation can hold other memory of the engine host process.

### 2. A load is the rest of a first read

**SB-4.** A load goes on from its commit (SB-18) as a first read does:
1. **Read what was appended.** Bytes appended after the capture are read by the committed follow's ordinary syncs, through the same resolver. They use this run's outside answers: the holders, ownership, and the subagent sidecars, with the agent listing caught up first. Pending agents are asked again where the mapping asks them, at their result and notification rows. Nothing polls them eagerly.
2. **End the read.** The end-of-read step runs as for any first read: SB-16 and SB-2 decide a fresh checkpoint inside its guard (written only when E moved, SB-13), and the exit is decided now. The newest window is placed and sent once before `following` (K-19, B-13). Then the workflows are synced, as after any first read. The capture's reads count toward the clean pass: a short read there has already fallen back cold.

A restored prefix holds no first-window pin. When an event-delivering follow places its window, the window's rows that lie in the prefix are read by the path an unpinned first read already takes (the parent's §5, IX-30). Those row reads are reported apart from the check and the suffix (§8).

**What differs from a fresh first read, and nothing else.** The prefix keeps the outside answers of the read that stored it. For example, a row marked MAWS's own while MAWS's engine was live stays marked, where a re-read after that engine exited would not mark it. The parent already accepts that a fold carries the answers of its moment (K-5, IX-3). Today's release-and-read-again shows a second fold, and a load shows the first. Everything from E on is this run's. The round trip (Acceptance 1) holds a load to a fresh first read given the same outside answers.

**SI-2. Tail-first beside a load.** Today a cold open of a session nothing follows starts a tail-first read and gives it a head start over the full read (`takesTail`, `TAIL_HEAD_START_MS`). With a checkpoint, the store's catalog and one stat decide between two cases:
- **The fast path should accept it** (§4). No tail is read, and the candidate starts at once. It is expected to answer before a tail would, and a head start would only delay it. If the candidate then falls back cold, the cold read takes the tail as today.
- **The file changed**, so the prefix must be checked. The tail runs as today and serves the newest window, and the candidate starts after the head start.

*Lost:* always running the tail, which delays the fast path by a head start for a read it does not need. Also lost: never running it, which leaves the newest window waiting on a long file's prefix check.

### 3. Identity and version

**SB-5. Key and owner.** A checkpoint is keyed by:
- the transcript's real path;
- the session id;
- the agent id and the parent tool-use id (null in stage 1, but kept in the key's form, since events embed them);
- the role.

The file's name is a digest of the key, so no path or id appears in a name. A load requires all five to match, and the owning app session in the header to be the loading follow's (SB-17). *Why the role:* the two roles' folds are not yet proven interchangeable. Loading a checkpoint in the other role is stage 3's, with its own proof (§9).

**SB-6. Version: fail closed.** A checkpoint records the store's format version and the engine host's build identity. It loads only when both equal the running engine host's. An engine host that cannot name its build identity reads and writes no checkpoint. *Why:* a form decodes against a row's bytes by the mapping of the build that encoded it (B-1, B-2), so a checkpoint from another build could rebuild events this build would not produce. The cost is that every update invalidates every checkpoint: that update's first launch reads as today, and every other occasion in Purpose loads.

**SB-6a. The build identity covers the code.** The identity is `buildIdOf` of the engine host's entry (`supervisor-files.ts`; reported in the supervisor's status, `detached.ts`), which hashes the entry file alone. That is enough only if every module a checkpoint's meaning depends on is inside what the hash covers: the fold's producers and readers, the codecs, the mapping, the injected service logic and the defines. M2 proves this on its head. M3 proves it again on the wired head, since code that nothing calls yet may not be in the bundle. If the engine host's build emits other files, or requires an external package on that path, the identity is widened to hash them too. A test holds it there, in the pattern of `src/engine-host/bundle-guard.test.ts`. *Lost, for now:* a hash of only the fold's resolved build inputs, so that an update that does not touch how transcripts are read keeps the store. To be safe it must cover every producer and reader; stage 3 takes it up (§9).

### 4. Checking the file

The owner's ruling (SI-1) is that the check is exact: a loaded follow shows what a fresh read of the file would show, apart from §2's first-fold answers. Every check runs inside SB-18's capture, so its result is used only if the file held still across the capture.

**SB-7. The prefix digest.** While a first read consumes the file, it computes a digest over every byte of [0, E). That covers every line, including lines without a uuid and the line ends. The checkpoint records the digest with E. *Why every byte:* the rows' fingerprints (B-8) cover only rows. An edit of equal length to a line without a uuid (a rewind marker, a `continued-in` row), or to a line whose uuid repeats an earlier one, changes the fold without changing any row. The digest is computed incrementally as lines are sealed, so no byte is read twice. It is at least 64 bits, and SU-1 chooses the function.

**SB-8. The fast path.** The checkpoint records the file's device, inode, birth time, size, modification time and change time, as the stat on the read's last pass saw them. If S₀ matches all six, the file has not been written since. The candidate then skips the prefix check and captures [E, S₀.size), which is at most the partial line. *Why these six:* the inode together with the birth time guards against inode reuse after a delete. The change time moves on any write, and no user-level tool can set it back. The modification time and the size catch an ordinary append.

**SB-9. The exact check.** Otherwise, S₀ must match the identity (device, inode, birth time) and its size must be at least E. The candidate then reads [0, E), computes the digest and compares it, before it captures the suffix. Then:
- **On a match**, the capture goes on (SB-18).
- **On a mismatch, another identity, or a size below E**, the checkpoint is deleted and the start falls back cold.

The check's bytes count as the follow's bytes read, and its time is reported separately (§8).

**SB-10. Never mixed.** A stored checkpoint and a new reading are never combined. A candidate that fails its check or drifts falls back cold before anything is shown (SB-18). These follows delete their key's checkpoint and never load one:
- a follow that reloads after its load, as in the parent's §7, or loses an occurrence;
- a follow read again (IX-18);
- a follow restarted afresh (IX-35);
- a follow stopped as `FOLLOW_RECOVERED`.

B-8 keeps checking every row a page reads, as for any follow.

### 5. The store

**SB-11. Where.** The store is `<userData>/engine-host/index/`, beside the engine host's `state/` and `journal/` directories. The engine host learns `userData` from `MAWS_USER_DATA` (`engine-host/index.ts`). The store is never beside the transcript (C4; D-12: MAWS keeps only an index). It lives on the machine whose engine host follows the transcript; for a session on another machine, that is the transcript's own machine (lane B). The directory is mode 0700 and every file in it 0600. It is excluded from Time Machine as SB-20 says. Nothing in it is synced, served by the endpoint or named in a log line.

**SB-12. Format.** One file per key:
- a fixed magic;
- the format version;
- a header: the key, the owning app session, the build identity, the six stat fields, E, the digest, counts, and a section table;
- the sections, each only its used bytes (SB-3a);
- a trailing checksum over everything before it.

A file whose checksum, magic, versions or section bounds fail is deleted and never read further. *Why a checksum of its own:* the atomic rename makes a torn write rare, but a store read after a crash, a full disk or a bad sector must fail closed.

**SB-13. Writes.**
- **The copy.** The checkpoint is encoded into its buffers on the follower's queue, at its point, so no later task can move the state under it. Its cost is part of the first read's and is measured (SU-2).
- **The write** runs off the follower's queue, on the store's one write queue. It writes a temp file in the store, fsyncs it, checks the generation (SB-17), then renames. This is a binary variant of `atomicWriteFile`, which today takes strings only.
- **A newer checkpoint** for a key replaces a pending one. A checkpoint whose E equals the stored one is not written again. *Advisory:* also skip a rewrite that moved E by little; the write cost decides how much is little.
- **Stop.** The store's stop is called from the engine host's shutdown body, which every exit runs (`duringShutdown` in `engine-host/index.ts`; production does not call `FsService.stop`). It moves every generation, gives a write under way a short bound to finish its rename (`STORE_STOP_BOUND_MS`, SI-3), and abandons the rest. Their temp files are removed then if it can, or by the next start's sweep. A handover is held up by at most that bound.

**SI-3. Defaults.** These are tunable values, each one line in the code:
- `STORE_MIN_BYTES` = 4 MiB: an E below this stores nothing, since such a read takes milliseconds;
- `STORE_CAP_BYTES` = 2 GiB: the directory's total, with the least recently used out first, where use is a load or a write;
- `STORE_FREE_FLOOR_BYTES` = 5 GiB: no write while the volume has less free, read by `statfs`;
- `STORE_STOP_BOUND_MS` = 500.

A file the cap pushes out is deleted, and the deletion is counted.

### 6. Lifetime

**SB-14. A checkpoint is deleted when:**
- a candidate finds its transcript gone or replaced, or fails its check (SB-9), or its owner does not match (SB-17);
- the fs service notices its transcript left the listing (`FsService.forget`, a purge under SB-17);
- the sweep finds its transcript gone or replaced, its version stale, or the file unreadable;
- its session is forgotten (SB-15);
- the cap pushes it out (SI-3);
- SB-2 or SB-10 asks for it.

**SB-14a. The sweep.** It runs in the engine host's fs service, once after the service's first listing at start, then every 24 h on an unref'd timer while the engine host runs. It also removes temp files left by a crash or an abandoned write. A parked or stopped engine host sweeps at its next start. This bounds how long a checkpoint outlives its transcript, as the owner ruled: deleted as soon as the service notices, and within a day while MAWS runs.

**SB-15. Purge on forget.** `session.forget` is the engine host's erase behind "delete conversation" (`engine-host/ipc.ts`). It purges every checkpoint whose header names that app session (SB-17: the generation first, then the files and temp files). The purge happens before `session.forgotten` is emitted, beside the erase of the state file and the journal that `session.forget` already does.

### 7. Privacy: what the store holds (the owner's ruling, 2026-12-19, SI-1)

A checkpoint holds offsets, lengths, fingerprints, the digest and structure. It also holds fragments derived from the transcript's content:
- the literal part of the forms, about 7% of an index in the load scene: words from held records, subagent metadata such as an agent's full prompt, and notices;
- the string pools: kinds, tool names and ids, keys, and short strings;
- the backfill context: a held record, words waiting for a turn, and held approvals.

It covers any session transcript MAWS reads, terminal-only sessions included. The transcripts themselves are plain text on the same disk; the store is a second copy of fragments of them.

The owner approved this posture as proposed:
- terminal-only sessions are stored too;
- a checkpoint is deleted when its transcript goes: as soon as the service notices, and within a day while MAWS runs. It can stay longer only when MAWS is not running at the time Claude Code removes an old transcript;
- it is purged when its session is forgotten, and no late write recreates it (SB-17);
- it is excluded from Time Machine (SB-20);
- it never leaves the machine.

A change to any of these goes back to the owner. MAWS's journal (X8) is no precedent for this store: it records only MAWS's own launches, and it prunes them.

### 8. Diagnostics

Each committed load is counted and listed under the parent's `wakes` line field as kind `load`. Its entry gives its role and its cause (`fast` or `checked`), and these figures, each reported separately:
- the check's milliseconds and bytes;
- the capture's suffix milliseconds and bytes;
- the prefix row reads the window needed;
- the time from the request to the first usable result, which is the window's commit for a follow that sends one, and the first complete answer for a quiet follow.

These are also counted:
- each fallback, by its cause (drift to another file, a shrink, a short read, a mismatch, an owner mismatch, a bad file);
- each refusal and disqualification, by its SB-16 or SB-2 reason;
- each write, with its encode milliseconds on the queue, its write milliseconds off the queue, and its bytes;
- each write refused by the fence;
- each deletion, by its SB-14 cause;
- a failure to confirm the exclusion;
- the store's total bytes.

As in the parent (B-17), a session is named only by its probe tag, never by an id or a path.

### 9. Scope: what this does not touch

- **No wire change.** The store is internal to the engine host. `WIRE_MINOR`, `fs.*` and `session.*` keep their schemas, and what a follow sends is the parent's B-13.
- **Not agents' transcripts, nor tail-first follows** (SB-2). An agent's follow is keyed by more than the path (SB-5), and is left for later.
- **Stage 2, not built here:** lowering `INDEX_BUDGET_BYTES` on a measured reading, since an eviction then costs only a load. After that, if a measured switch back shows no loading state, dormant indexes can move from memory to disk.
- **Stage 3, not built here:**
  - loading a checkpoint in the other role, so that a resume's finished event-follow read serves the history follow after it (ticket 1176 item 2, the finished-read case);
  - the fold-input version in place of the build identity (SB-6a).

  A resume during an unfinished read is item 2's own work: a cut at the read's next safe flush, handed to the successor in memory. Ticket 777's seam rule (S1) is still wanted, for the separate race recorded on ticket 1176.
- **Not the encoder's cost** (ticket 1176 item 3). That stays the cost of each transcript's one parse per build.
- **U-6** (the parent) no longer bears on correctness here, since the check is exact. Its finding could only argue for relaxing SB-9, and that goes back to the owner.

### Architectural notes and pitfalls (advisory)

- **E is not `core.offset`.** `consume` advances the offset past a partial line, which it keeps in `partial`. E is that offset minus the partial's length, and the restored core starts at E with no partial. The digest stops at E too, so it is updated with sealed lines, not with raw chunks.
- **The numbering is shared.** The follower and the index share one `UuidKeys` (M2b). Restore the keys first, then the rows and the index, which refer to them by number.
- **The service's per-follow workflow state** (`FollowEntry.workflows`, `workflowIds`) is empty at the checkpoint point, since `syncWorkflows` waits on `started`. For that reason SB-2 refuses any service-appended occurrence instead of storing those maps. If that ordering ever changes, the refusal catches it.
- **`FileReader.stat` answers the inode and size only** (`FsFileReader`, from `fstat` on the opened handle). The fast path and the drift check need the device, the birth time, and the modification and change times from that same `fstat`. So the reader's stat is widened, rather than paired with a second stat that could see another file.
- **The shadow switch** compares a follow's index with its own log. A loaded follow has no log for its prefix, so it never runs under the switch, and the shadow's eviction cycle stays a rebuild. Tests compare a load with a separate, fresh oracle follow.
- **A transcript being written during the capture is the common case.** mawsd keeps sessions running across a relaunch. The capture reads its growth as an append, and the committed follow's syncs read the rest (SB-18). Only a replacement, a shrink, a short read or a mismatch reads it cold.
- **One queue for the store.** Writes, purges and the sweep all touch files that a pending write may still rename into place, so they are serialised on the store's one queue (SB-17).

### Empirical unknowns

- **SU-1. Which digest, and what it adds to a first read.**
  - *Move (M1):* a bench on unit:darwin, in the pattern of `tail-first-bench.test.ts`. In one job, it runs the first read of the generated 300 MiB transcript with the digest off and with each candidate, and prints each ratio of medians without asserting on it. The candidates are the incremental `node:crypto` hashes (sha256, sha1, md5), plus `zlib.crc32` for reference only, since it is 32 bits.
  - *Bar, read by the spec's author at M1:* the digest adds at most 3% to the first read's median. The strongest candidate under the bar is chosen, with at least 64 bits. If none is under it, the author decides from the figures: for example, a candidate at its measured cost, or hashing sealed lines on a worker thread.
- **SU-2. What a load and a write cost.**
  - *Estimate:* loading the 300 MiB session's index, about 30 MiB, takes 50 to 100 ms. That is a hypothesis about hydration alone. An uncached first window's rows took 32 to 81 ms in IX-25, and launch contention multiplied the tail's read in IX-32.
  - *Move:* a bench at M1 for hydration and encode, on unit:darwin, printed without a verdict. Then M4's measured readings, each part taken separately (Acceptance 5).
  - *Bar:* the author sets the bars at the reading, as U-2 was set in the parent.

## Acceptance & Verification

1. **A load equals a fresh first read.** A differential suite runs over the parent's fixtures and its generator:
   - Each transcript is cut at many points. At each cut it is read to the cut, checkpointed, encoded, decoded, and appended to.
   - The result is loaded and read to the end.
   - Every answer is compared with a fresh first read of the whole file, given the same outside answers. The answers compared are the newest window, the page before a cursor, `seek`, the seam, cron history, an agent's slice and bounded pages. Every sent event, batch and state is compared too.

   The generator's transcripts are under `STORE_MIN_BYTES`, so the suite sets a test-only minimum through the store's options. It asserts that restores actually ran for both roles. Cuts refused on purpose (SB-2, SB-16) are counted apart from restores, so the suite cannot pass with no restore at all. It runs with `pnpm test src/engine-host/fs/index-store-differential.test.ts` (the file's name is advisory) and fails on any difference.
2. **Absence, failure and races are decided again, never replayed.** Unit tests show these cases:
   - A holder that exited while no follow existed gets its exit supplied by the load, as a fresh read supplies it.
   - A first read where an ancestor's re-read throws after a branch installed its leaf takes no checkpoint, then or later in that follow's life. The same holds for a read that came back short or empty and then found no file (`absent`), and for a start finished by `refoldHere` (SB-16).
   - No checkpoint is written for any SB-16 or SB-2 reason, and each is counted by its reason.
   - A `session.forget` or `FsService.forget` that lands while a read is still running, before its write is queued, leaves no checkpoint and no temp file once both finish. The late put is refused by the fence.
   - A transcript rebound from app session A to app session B is read from nothing by B, and A's checkpoint is deleted. Forgetting B then leaves nothing for that transcript.
3. **Changes fail closed, and a candidate is never shown before its commit.** Unit tests cover each of these cases:
   - an unchanged file: the fast path, with no prefix check, no forward read of the prefix and no tail read;
   - a grown file: the check, then the suffix;
   - a replaced file, a shrunk file, and a reused inode with a new birth time;
   - an equal-length edit of a line without a uuid, and an equal-length edit of a line whose uuid repeats;
   - a file that grows during the capture: it commits, and every appended byte is read once;
   - the file replaced, or shrunk, during the check: it falls back cold;
   - workflow progress arriving while a candidate is pending, which reaches the committed follow once or, after a fallback, the cold follow once;
   - a store file replaced between the catalog's lookup and the read (SB-19);
   - a torn or truncated store file, and a wrong magic, format version or build identity.

   In each case the start either falls back cold, or commits only a candidate that matched its check and did not drift. Every answer then equals a fresh read of the file as it stands, and nothing about the candidate was visible before its commit.
4. **The store keeps its bounds.** Unit tests show these behaviours:
   - files are 0600 in a 0700 directory;
   - only used bytes are written: a section allocated larger carries none of its unused tail;
   - the exclusion is confirmed at each open before any write, and when confirming fails or times out, nothing is written for that host's life (SB-20);
   - `session.forget` purges the session's checkpoints, and a pending write's temp file never becomes a checkpoint;
   - a transcript leaving the listing purges its checkpoints;
   - the store's stop, called from the shutdown body, ends within `STORE_STOP_BOUND_MS` with a write under way;
   - the sweep removes entries that are gone, replaced, stale or unreadable, and orphan temp files;
   - the cap pushes out the least recently used entry, and no write happens under the free-space floor;
   - an engine host without a build identity reads and writes nothing;
   - the build identity changes when any module on the checkpoint's path changes (SB-6a), on M2's head and again on M3's.

   On unit:darwin, a test reads the real exclusion mark off the directory. It is listed in `scripts/darwin-unit-files.sh` with the guard that file uses.
5. **Measured, through CI-opt's queue on the measured lane, in `e2e:load-diag` (M4).** Each reading below must show its evidence; a reading whose evidence is absent or invalid is refused, never counted as a pass.
   - **A checked load.** A history checkpoint for the 300 MiB session is committed to the store; the diagnostic waits on the write's report. A controlled, nonempty append then goes to its transcript, before the eviction cycle's quiet. The cycle's switch back must be a committed `load` with cause `checked`. The reader and its report (`test/support/load-release.ts`) must distinguish such a load from a backfill, and must check that exactly the appended bytes were parsed. The check, the suffix, the prefix row reads and the first usable result are reported separately. Under the shadow switch, and with the store off, the same cycle stays a `rebuild` with cause `eviction`.
   - **A fast load.** In the `eventFollow` step, a disk session reopened after its follow was let go is a committed `load` with cause `fast`. It must read no bytes to check its prefix, no forward bytes of the prefix, and no tail. The prefix row reads its window needs are reported separately. Its time runs to the window's commit, not to `started`.
   - **CPU per open.** For one session and one role in one run, the engine host's cumulative CPU (`process.cpuUsage`, or what the host can report) is measured around a cold open, from the open to its first usable result. It is measured first with the store on, then again with the store switched off. Writes are settled first, each open is isolated, and each store-on open is confirmed as a real load from its `load` entry. The switch is a runtime seam that exists only under `MAWS_E2E=1`, in the pattern of the eviction seam, and is never a setting. Launch CPU as a whole follows from this per-open figure and the opens a launch makes. No second launch is compared: a relaunch reseeds the scene, and the host samples only every few seconds.
   - **Write cost.** The encode on the queue and the write off it are reported for each checkpoint written.

   The spec's author sets the bars at the reading and records them here, with the figures.
6. **No regression.** These gates stay green:
   - class 1a (`static,unit,probes`) for Acceptance 1 to 4, including the parent's index differentials, dormancy, first-window, reload and release-switch suites;
   - `e2e:desk-web`, and `e2e:load-counts` for the parent's shadow and release behaviour (the shadow excludes loads);
   - `e2e:load-diag` for every reading in Acceptance 5;
   - `unit:darwin` for the benches and the real exclusion mark.

   The other measured groups (`e2e:load`, `e2e:load-stress`, and the `e2e:load-ab*` groups, which need a peer build) are not required. M4's changes leave their paths unchanged.

**Verification call (the one entry at authoring):**
- `doperpowers:adversarial-reviewer` gives one independent spec review of the architecture, and one of the execution section's buildability, in the same round.
- `doperpowers:review-code` runs at **high** on the whole branch before it lands. This is a new on-disk format, and a defect could show a person wrong history across restarts.
- A `doperpowers:plan-executor` runs the execution.

## Execution

### Constraints on every milestone

- The parent's binding rules hold unchanged, except where this spec amends them. SB-11 to SB-20 amend B-7's "nothing is written in MAWS's own store" for checkpoints. The rules that still hold include B-13 (what a follow sends), B-12 (no new shapes), B-8 (every row read is checked) and IX-14 (holder calls in order).
- Gates run through `scripts/ci-gate.sh`, using the groups Acceptance 6 names. Measured groups run only through CI-opt's queue, on a head the spec's author confirms.
- Nothing in the repo names a path, a person, a machine, or a figure from anyone's own disk. The store's tests use temporary directories.

### Sequencing

M1 and M2 are independent, since M2 treats a checkpoint's sections as opaque bytes. M3 needs both, and M4 needs M3.

### M1: the checkpoint, the codec, the restore and the digest

**Goal.**
- Take a checkpoint inside `endBackfill`'s guard, under SB-16 and SB-2, with its disqualifier tracked over the follow's whole life.
- Encode and decode it.
- Restore a `ChainFollower` from it, with its `TranscriptIndex`, lookups and delivery state.
- Compute the digest during the first read (SB-7) and widen the reader's stat (SB-8). SU-1's bench chooses the digest.

This proves Acceptance 1, and Acceptance 2's clean-pass and refusal cases, all in memory, with no disk. SU-2's bench prints the hydration and encode figures.

**Produces:**
- `FoldCheckpoint`: the decoded, in-memory checkpoint that a restore reads;
- `ChainFollowerOptions.checkpoint`: told inside the guard, on the queue, with either the encoded sections (SB-13's copy), E's stat fields and digest, or a refusal or disqualification reason;
- `FileReader.stat`, widened to SB-8's six fields from one `fstat`;
- `ChainFollowerOptions.resume`, and the matching option for the index: restore from a `FoldCheckpoint`;
- `encodeCheckpoint` / `decodeCheckpoint`: SB-12's sections, without the file's header and trailer;
- `PrefixDigest`: the chosen function, extended past E over what a load reads, for its next checkpoint (SB-4).

**Scope:** no file, and no service wiring.

### M2: the store

**Goal.** `IndexStore` keeps checkpoints on disk, as SB-11 to SB-15, SB-17, SB-19, SB-20 and SI-3 say:
- the directory, its modes, and the exclusion confirmed at each open;
- SB-12's file, with its header and trailer, and the binary atomic write;
- the one queue, carrying writes, the fence, purges and the sweep;
- generations per transcript key and app session;
- the in-memory catalog of headers, as hints for SI-2;
- the cap, the floor, the sweep and a bounded stop.

It proves that the build identity covers the checkpoint's code, and widens the identity where it does not (SB-6a). This proves Acceptance 4, except for the service's own triggers, which M3 wires.

**Produces:**
- `StoreKey`: SB-5's five parts and their digest.
- `IndexStore`:
  - `open()` confirms the exclusion (SB-20);
  - `lookup(key)` returns the catalog's header or null, as a hint only;
  - `read(key)` returns one verified snapshot `{ header, sections }`, or a miss after deleting a bad file (SB-19);
  - `generation(key, appSessionId)` is read when a read begins;
  - `put(key, header, sections, generation)` is refused under a stale generation;
  - `remove(key, cause)`;
  - `purgeTranscript(path)` and `purgeAppSession(appSessionId)` move the generation first;
  - `rebound(path, from, to)` moves the generation of the session the transcript left;
  - `sweep(exists)`;
  - `stop()` is bounded.
- `StoreHeader`: SB-12's header fields.

**Scope:** no follow. The sections are opaque.

### M3: the load path

**Goal.** Wire the service so that:
- the session's history follow and its event-delivering follow consult the store before their first read, in `quietFollow` and `followSession`, which are already asynchronous before `newFollow`;
- a load is a private candidate that commits into the map in one step or falls back cold within the same start (SB-18);
- requests wait on the start, bounded by `SNAPSHOT_WAIT_MS`;
- SI-2 decides the tail;
- checkpoints are written from `ChainFollowerOptions.checkpoint` under the read's generation;
- SB-10's follows delete their checkpoint and never load;
- `FsService.forget` purges by transcript, `bind` reports a moved transcript to the store (SB-17), and the sweep's first run and timer are wired (SB-14a);
- `session.forget` purges (SB-15);
- the store's `stop` is called from the engine host's shutdown body (SB-13);
- §8's diagnostics are counted;
- the `MAWS_E2E=1` runtime seam switches the store off and on.

It proves Acceptance 2's absence and race cases, Acceptance 3, the service's part of Acceptance 4 (including SB-6a again, on the wired head), and Acceptance 6's unit and e2e gates.

**Consumes:** M1's options and codec, and M2's `IndexStore`.

**Scope:** session transcripts only, and no wire change.

### M4: measured, then landing

**Goal.** Take Acceptance 5's readings on the measured lane, with bars the spec's author sets at the reading. If a bar is missed, the author decides, as with the parent's U-2. Then comes the whole-branch review at high, the retrospective, and the landing.

M4 adds what the readings need to the scene and the diagnostics:
- the committed history checkpoint and its report;
- the controlled append before the eviction cycle's quiet;
- the `eventFollow` reopen after a release;
- the store's runtime seam;
- the per-open CPU reading;
- the reader's distinction between a load and a backfill (`test/support/load-release.ts`).

**Binding:** every scene and diagnostic change is additive, behind an option that only `e2e:load-diag` sets. With the option off, the scene, the diagnostics and the readers behave exactly as at the parent's pin, so the paths of `e2e:load`, `e2e:load-stress`, `e2e:load-counts` and `e2e:load-ab*` do not change.

## Outcomes & Retrospective

Pending.
