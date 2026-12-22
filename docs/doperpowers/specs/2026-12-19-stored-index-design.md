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
- [x] Spec review: the architecture, and the buildability of the execution section (three rounds, to `0f4f760c1`).
- [x] (2026-12-19) M1: the checkpoint, its codec and the restore; the digest; the round trip. SU-1 read and ruled (CRC-32); SU-2 printed. Reviewed at high; its findings fixed.
- [x] (2026-12-19) M2: the store on disk: format, writes, the fence, versions, lifetime; one directory per build (SB-11a). Two review rounds; findings fixed or closed by the handover stop.
- [x] (2026-12-19) M3: the load path in the service; the absence, race and change proofs. Reviewed at high; SB-17 rewritten to an owner check at commit; a bounded cold-open realpath added after `e2e:load-counts` found the unbounded one.
- [x] (2026-12-21) M4: the measured readings, the author's bars, and the landing (review at high). Both `e2e:load-diag` runs (50747378561, 50756214182) meet every bar; whole-branch review at high; gated (class 1a, `unit:darwin`, `e2e:desk-web`, `e2e:load-counts`). The landing is the architect's.
- [x] (2026-12-21) Stage 1 landed on master as `9939dfd50` (PR #1209).
- [x] (2026-12-22) Stage 3's fold-input version read and dropped (SI-4).
- [ ] (2026-12-22) Stage 2: the soft budget is built with unit tests (SI-5). Its measured reading (Acceptance 7) is owed.

## Terms

- **First read:** a follow's read from nothing to the end of the file. It ends at the end-of-read step: `ChainFollower.endBackfill` and what follows it, which is a supplied exit for a gone process, the newest window sent, and `following`. Otherwise the terms are as in the parent: follow, history follow, event-delivering follow, row, occurrence, index, form, dormant, epoch, oracle.
- **Checkpoint:** a copy of a clean first read's fold state, taken inside the end-of-read step's once-only guard, before any of its decisions (SB-1, SB-16). It carries what is needed to check it against the file.
- **Fold state:** what the resolver and the index hold that a later read of the same bytes depends on: rows, occurrences and their forms, lookups, the resolver's core, the backfill context, and the delivery state that names ids.
- **E:** the checkpoint's end, the byte after the last complete line its read consumed. Nothing at or past E is in a checkpoint.
- **Load:** a follow whose first read starts from a restored core rather than from offset 0 (SB-18). It is the rest of a first read (SB-4).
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
- folding a suffix onto a prefix the file no longer holds;
- reading a file that was half replaced.

Five invariants close them, and the sections below apply them.

**SB-16. Clean pass.** A checkpoint is taken only from a first read that finished in one clean pass. The decision is made inside `endBackfill`'s once-only guard (`if (this.backfillEnded || this.stopped) return`), before `supplyExit`, so it is made once, on whichever path ends the read: `start`, `syncHere` and `refoldHere` all call it. The follow's fold is disqualified for the rest of its life, and takes no checkpoint, once any of these has happened in it:
- a task threw;
- a read came back short, empty or interrupted (`readForward` answering false, `core.interrupted`, or a sync outcome other than `complete`);
- a reload reconciled (the epoch moved);
- a re-fold ran;
- the resolver held a branch;
- a holder call or a reload was owed.

*Why:* a failure with partial progress can leave the fold in a state no clean read produces. One example: a branch installs its new leaf and its row before it awaits an ancestor's re-read (`FollowerCore` around its leaf change). If that read throws, the uuid stays in `rows`, and a later poke skips the line as already read. The flags at the end of the read need not show it. So the rule is the fold's whole history, not its flags at the end. A load ended by read-again (SB-18) is replaced by a new follow, whose own pass decides its checkpoint.

**SB-17. Producer fence: the owner checked at commit** (rewritten 2026-12-19). Every write carries its owner, the app session the read that produced it was made for. On the store's queue, immediately before the rename, the store asks `owns(key, appSessionId)`, which the service supplies:
- `owns` is synchronous. It reads only the service's current binding table and its set of retiring app sessions, with no await and no cache, so its answer is true exactly at that instant: the transcript is bound to that app session now, and that app session is not retiring.
- A write whose owner check fails is refused and its temp file removed.
- `session.forget` marks its app session retiring at the moment the forget is accepted (past its live and adoption guards), synchronously and for good (app session ids are never reused), with no await between the mark and putting its purge on the store's queue. A forget that its guards refuse leaves no mark: until a forget is accepted the session still owns its data, so writes during the guards are legitimate, and any put whose check runs after the mark is refused at commit. So a write already past its check renames before the purge runs, and the purge deletes what it wrote. That ordering, of a purge against a write already past its check, is the only thing the generation still provides. `FsService.forget` (the transcript left the listing) and the store's stop move the generation for the same reason.
- A bind of transcript T to app session S, by `bind` or by the scan's direct bind, deletes every role of T whose header owner is not S. In this build's directory this is done at once, through the in-memory catalog by path. In other builds' directories it is done by the owner check at load and by the sweep. No knowledge of the pair it displaced is needed.
- `session.forget(A)` purges by header owner A across every build's directory, and also the transcripts bound to A. A failed erase follows SB-15's tombstone rule.
- On reuse, the owner in the header must still be the loading follow's app session. Otherwise the checkpoint is deleted and the transcript is read from nothing.

*Why a check at commit, not a generation moved at each ownership event:* the first design fenced by a generation the service moved at every forget and rebind, so it had to notice each event. Reviews kept finding events it missed. A `/clear` moves A from X to Y and then binds B to X, so the displaced pair was already gone when B bound. A producer admitted during a forget's erase took the new generation. Each missed event is a privacy leak. A check made at commit needs no list of events. *What it gives up:* a put from A, made before A was rebound away from T and back to T, can land, but it is A's own data on A's own transcript. *Precedent:* the observed-facts store fences its recovery against a forget (`observed-facts.ts`).

**SB-18. A load is a first read from a restored core.** A load's follow is made, put in the service map and started exactly as any follow is. The only difference is where its first read starts: its resolver, index and delivery state come from the checkpoint, and the read goes on from E. Until its end-of-read step it is a first read in progress like any other: it answers B-12's not-ready shapes and holds back what it delivers (`follow.ts`'s header). So every service path reaches it the way it reaches a cold first read in progress today:
- holder changes and re-folds are told to it in IX-14's order, because the registry's callback reaches every mapped follow; a re-fold disqualifies its fold (SB-16), and `refoldHere` resolves a held branch as it does for any read;
- a relocation repoints it, through the poke (K-20);
- an index fault takes IX-18's read again;
- a forget or a bind fences it (SB-17);
- workflow progress is delivered into it at the call, as into any follow in the map (K-17).

A load runs in this order, on the follower's queue:
1. **An empty report first.** The load sends the ordinary empty `backfilling` report (no chain, leaf, gap or skipped lines) before any restored state is installed. Nothing derived from the checkpoint is reported until the check has passed. *Why:* `start` reports `backfilling` with the core's chain length, leaf, gap and skipped lines, and `Follow.stateChanged` sends that report at once, so reporting a restored core before its check would publish state from a file that may have changed.
2. **The check, before any byte past E is folded.** A stat S₀ (SB-8) is taken, and either the fast path accepts it or the exact check runs over the stored segments (SB-7, SB-9).
3. **The cut.** On both paths, a fresh stat S₁ of the path is taken after the check, through a new open (`FsFileReader` opens per stat). A missing file, a changed device, inode or birth time, or a shrink is drift. A shrink is a size below E, or below a size seen earlier in this load (S₀, then S₁). The checkpoint's recorded size is not one of them: it can count an unsealed line past E that was never folded. Otherwise the load reads on from E to S₁.size through the restored resolver, and the follow's ordinary syncs read anything appended after. After a nonempty suffix, one more stat of the path is taken once the suffix is read. The same drift rule applies to it, and growth there is never drift. The next checkpoint's stat stays S₁, the one that matches its E. *Why a second stat:* a checkpoint of complete lines has a recorded size equal to E, so a fast S₀ alone can never move E. And a file replaced during the check's last read can still return every old byte, from the handle that read already had open. *Why the stat after the suffix:* the suffix is read through a handle opened before its reads ran, so a replacement during them would otherwise go unseen until the next sync.
4. **The rest of the first read**, from here on as SB-4 says.

**On drift or a failed check, the load ends through IX-18's read-again path**, with its own cause, `store`. The checkpoint is deleted, and the follow is dropped and followed again from nothing (`readAgain`): a history follow quietly, an event-delivering follow with `FOLLOW_RECOVERED`. This holds after a suffix page has already been flushed, too. The follow's place in the map carries over, as read-again already carries it, and the read's producer fence is carried through the recovery too (M3 threads it there; read-again did not carry a fence before). Read-again makes a new `FollowEntry`, so the entry's workflow dedup state (`workflows`, `workflowIds`) starts empty, and the new follow's first workflow sync delivers the current progress the way a fresh follow's does. A `store` read-again is counted and logged. It is not charged against IX-18's bound (the index-fault count that turns a second throw indexless) or IX-35's restart bound. It launches no second tail-first read when a tail already served this open. The restored state is never reconciled against the file, and nothing is retracted, since nothing from it was published. *Why read-again, not a reset in place:* `sync` reloads after partial progress, and `freshCore` keeps the shared keys, the delivery counts and the suffix pin. A restart in place would need new mechanism across several layers. Read-again already starts a follow over from nothing, and every service path already handles it.

*Why a first read in the map:* every path that keeps a follow right reaches only the follows in the map: the holder registry's re-folds, relocation, IX-18's recovery, the forget and bind fences, and workflow delivery. A load in the map is reached by all of them with no path taught about loads. A load held outside the map would need each such path to learn about it, and a missed path would leave a branch held for good, a lost index committed, or an old path polled.

*Why growth is not drift:* mawsd keeps sessions running across a relaunch, so a transcript still being written while its load checks it is the common case the store exists for. A rule that read such a transcript cold would defeat the store.

*What the exact check covers:* the check the owner ruled (SI-1) binds the stored prefix [0, E) against the file as it is read now. Across the load's short window, a file that only grew under the same inode and birth time is taken as appended to, which is the live follow's own assumption between any two of its reads (the parent's §7, K-3). A replacement and a shrink both count as drift. `FsFileReader.read` answers no bytes for another inode, and the cut's fresh stat (step 3) catches a replacement that a handle already open would hide.

*The residual, accepted:* the check cannot see a rewrite in place under the same inode that lands during its window. A live follow has the same exposure between any two reads. It is accepted there, and it is accepted here for the same reason.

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

**SB-4.** Once its check passes (SB-18), a load goes on as any first read does:
1. **Read what was appended.** The bytes from E on are read through the restored resolver, and anything appended later is read by the follow's ordinary syncs. They use this run's outside answers: the holders, ownership, and the subagent sidecars, with the agent listing caught up first. Pending agents are asked again where the mapping asks them, at their result and notification rows. Nothing polls them eagerly.
2. **End the read.** The end-of-read step runs as for any first read: SB-16 and SB-2 decide a fresh checkpoint inside its guard (written only when E moved, SB-13), and the exit is decided now. The newest window is placed and sent once before `following` (K-19, B-13). Then the workflows are synced, as after any first read.

A restored prefix holds no first-window pin. When an event-delivering follow places its window, the window's rows that lie in the prefix are read by the path an unpinned first read already takes (the parent's §5, IX-30). Those row reads are reported apart from the check and the suffix (§8).

**What differs from a fresh first read, and nothing else.** The prefix keeps the outside answers of the read that stored it. For example, a row marked MAWS's own while MAWS's engine was live stays marked, where a re-read after that engine exited would not mark it. The parent already accepts that a fold carries the answers of its moment (K-5, IX-3). Today's release-and-read-again shows a second fold, and a load shows the first. Everything from E on is this run's. The round trip (Acceptance 1) holds a load to a fresh first read given the same outside answers.

**SI-2. Tail-first beside a load.** Today a cold open of a session nothing follows starts a tail-first read and gives it a head start over the full read (`takesTail`, `TAIL_HEAD_START_MS`). With a checkpoint, the store's catalog and one stat decide between two cases:
- **The fast path should accept it** (§4). No tail is read, and the load starts at once. It is expected to answer before a tail would, and a head start would only delay it. If the load then ends through read-again (SB-18), the new follow's read has no tail. Getting there needs the file replaced or shrunk during the load's first moments, and it costs that one open what a cold open without tail-first costs.
- **The file changed**, so the prefix must be checked. The tail runs as today and serves the newest window, and the load starts after the head start.

*Lost:* always running the tail, which delays the fast path by a head start for a read it does not need. Also lost: never running it, which leaves the newest window waiting on a long file's prefix check.

### 3. Identity and version

**SB-5. Key and owner.** A checkpoint is keyed by:
- the transcript's real path. Discovery lists a lexical path, so the service resolves the real path at each cold open and remembers the last one it resolved, so that a purge can still name the checkpoint after the transcript is gone.;
- the session id;
- the agent id and the parent tool-use id (null in stage 1, but kept in the key's form, since events embed them);
- the role.

The file's name is a digest of the key, so no path or id appears in a name. A load requires all five to match, and the owning app session in the header to be the loading follow's (SB-17). *Why the role:* the two roles' folds are not yet proven interchangeable. Loading a checkpoint in the other role is stage 3's, with its own proof (§9).

**SB-6. Version: fail closed.** A checkpoint records the store's format version and the engine host's build identity. It loads only when both equal the running engine host's. An engine host that cannot name its build identity reads and writes no checkpoint. *Why:* a form decodes against a row's bytes by the mapping of the build that encoded it (B-1, B-2), so a checkpoint from another build could rebuild events this build would not produce. The cost is that every update invalidates every checkpoint: that update's first launch reads as today, and every other occasion in Purpose loads.

**SB-6a. The build identity covers the code.** The identity is `buildIdOf` of the engine host's entry (`supervisor-files.ts`; reported in the supervisor's status, `detached.ts`), which hashes the entry file alone. That is enough only if every module a checkpoint's meaning depends on is inside what the hash covers: the fold's producers and readers, the codecs, the mapping, the injected service logic and the defines. M2 proves this on its head. M3 proves it again on the wired head, since code that nothing calls yet may not be in the bundle. If the engine host's build emits other files, or requires an external package on that path, the identity is widened to hash them too. A test holds it there, in the pattern of `src/engine-host/bundle-guard.test.ts`. *Lost, for now:* a hash of only the fold's resolved build inputs, so that an update that does not touch how transcripts are read keeps the store. To be safe it must cover every producer and reader. Stage 3 weighed it and dropped it on its reading (§9, SI-4).

### 4. Checking the file

The owner's ruling (SI-1) is that the check is exact: a loaded follow shows what a fresh read of the file would show, apart from §2's first-fold answers. Every check runs on the follower's queue before any byte past E is folded (SB-18).

**SB-7. The prefix digest is a list of segments.** The digest is a list of (start, end, hash) tuples over consumed bytes, contiguous from 0 to E, covering every line, lines without a uuid and the line ends included. A first read from nothing records one segment, [0, E), hashed as its lines are sealed. A load that reads a suffix appends that suffix's segment [E, E′), hashed as it is folded, and its next checkpoint carries the stored list plus that segment. The exact check reads and hashes each stored segment. *Why a list:* no Node hash resumes from a finished digest's value, so a suffix cannot extend a stored digest. The list gains one entry per load that moves E, which keeps it short, so nothing is merged. *Why every byte:* the rows' fingerprints (B-8) cover only rows. An edit of equal length to a line without a uuid (a rewind marker, a `continued-in` row), or to a line whose uuid repeats an earlier one, changes the fold without changing any row. Each segment's hash is computed incrementally as its lines are sealed, so no byte is read twice to make it. The function is CRC-32, chosen at SU-1's reading (2026-12-19). The spec's author lowered the earlier 64-bit bar, for these reasons:
- the digest guards against accidental change, not an adversary;
- a miss needs both a rewrite in place under the same inode, already rare (U-6), and a 2⁻³² collision; CRC-32 also catches every burst of 32 bits or fewer, so a short equal-length edit of a line is always caught;
- the rows' CRC-32 fingerprints (B-8) and the segment bounds sit beside it;
- the cost counts twice: on every first read (0.7% against sha1's 5.4%), and on every checked load of a grown file (about 25 ms against 180 ms of hashing for 300 MiB), where a stronger hash would be the largest part of the load.

The owner's exact check (SI-1) stands: every stored byte is read again and verified. Only the detector's strength is a technical choice.

**SB-8. The fast path.** The checkpoint records the file's device, inode, birth time, size, modification time and change time, as the stat on the read's last pass saw them. If S₀ matches all six, the file has not been written since. The load then skips the check, and its first read goes on from E. *Why these six:* the inode together with the birth time guards against inode reuse after a delete. The change time moves on any write, and no user-level tool can set it back. The modification time and the size catch an ordinary append.

**SB-9. The exact check.** Otherwise, S₀ must match the identity (device, inode, birth time) and its size must be at least E. The load then reads each stored segment, hashes it and compares it, before any byte past E is folded. Then:
- **On a match**, the first read goes on from E (SB-18).
- **On a mismatch, another identity, or a size below E**, the checkpoint is deleted and the load ends through read-again with cause `store` (SB-18).

The check's bytes count as the follow's bytes read, and its time is reported separately (§8).

**SB-10. Never mixed.** A stored checkpoint and a new reading are never combined. A load that fails its check or drifts ends through read-again with cause `store`, before anything derived from the checkpoint is published (SB-18). These follows delete their key's checkpoint and never load one:
- a follow that reloads after its load, as in the parent's §7, or loses an occurrence;
- a follow read again (IX-18);
- a follow restarted afresh (IX-35);
- a follow stopped as `FOLLOW_RECOVERED`.

B-8 keeps checking every row a page reads, as for any follow.

### 5. The store

**SB-11. Where.** The store is `<userData>/engine-host/index/`, beside the engine host's `state/` and `journal/` directories. The engine host learns `userData` from `MAWS_USER_DATA` (`engine-host/index.ts`). The store is never beside the transcript (C4; D-12: MAWS keeps only an index). It lives on the machine whose engine host follows the transcript; for a session on another machine, that is the transcript's own machine (lane B). The directory is mode 0700 and every file in it 0600. It is excluded from Time Machine as SB-20 says. Nothing in it is synced, served by the endpoint or named in a log line. The code lives in `src/engine-host/store/`, beside the session-state store; the fs service reaches it through that module, and the read-only guard (`test/support/read-only-guard.test.ts`) allows `src/engine-host/fs/` no other write-capable import.

**SB-11a. One directory per build** (2026-12-19). Each build's checkpoints live in their own subdirectory, `index/<buildId>/<keyhash>.idx`. A host writes and loads only inside its own build's directory. Only the sweep removes another build's directory, and only once that directory's newest file is older than a handover window (10 min). The cap (SI-3) counts every build's directory. A purge (SB-15, SB-17) covers every build's directory, since a forget must leave no fragment of the session under any build. A file that vanished is a miss, never an error. *Why:* two engine hosts of different builds overlap during a handover and share the store. With names that carry no build, the draining host and its successor would write the same names, and each would delete the other's files as stale, including files a live host is loading.

**SB-12. Format.** One file per key:
- a fixed magic;
- the format version;
- a header: the key, the owning app session and a digest of it (so a purge by owner that reads only headers can tell a damaged owner from another session's, and deletes what it cannot verify), the build identity, the six stat fields, E, the digest, counts, and a section table;
- the sections, each only its used bytes (SB-3a);
- a trailing checksum over everything before it.

A file whose checksum, magic, versions or section bounds fail is deleted and never read further. *Why a checksum of its own:* the atomic rename makes a torn write rare, but a store read after a crash, a full disk or a bad sector must fail closed.

**SB-13. Writes.**
- **The copy.** The checkpoint is encoded into its buffers on the follower's queue, at its point, so no later task can move the state under it. Its cost is part of the first read's and is measured (SU-2).
- **The write** runs off the follower's queue, on the store's one write queue. It writes a temp file in the store, fsyncs it, checks the generation (SB-17), then renames. This is a binary variant of `atomicWriteFile`, which today takes strings only.
- **A newer checkpoint** for a key replaces a pending one. A checkpoint whose E equals the stored one is not written again. *Advisory:* also skip a rewrite that moved E by little; the write cost decides how much is little.
- **Stop.** The store's stop is called from the engine host's shutdown body, which every exit runs (`duringShutdown` in `engine-host/index.ts`; production does not call `FsService.stop`). It moves every generation, gives a write under way a short bound to finish its rename (`STORE_STOP_BOUND_MS`, SI-3), and abandons the rest. Their temp files are removed then if it can, or by the next start's sweep. A handover is held up by at most that bound. A handover stops the old host's store earlier, at its freeze and before the successor starts (2026-12-19): the generation moves, new writes are refused, and writes in flight finish or cancel within the same bound. Loads on the old host still read. If the handover then aborts and the old host runs on, its store stays stopped for the rest of that host's life: it loads but writes no checkpoint. *Why:* reopening would need a fresh fence against a successor that may have started and purged; an aborted handover is rare, and the next host's first reads write what this one skipped. *Why:* a draining host that still wrote after its successor purged a session would recreate the fragments the purge removed, in its own build's directory, until the sweep. A fence across the two processes is not needed once the old host writes nothing past the freeze.

**SI-3. Defaults.** These are tunable values, each one line in the code:
- `STORE_MIN_BYTES` = 4 MiB: an E below this stores nothing, since such a read takes milliseconds;
- `STORE_CAP_BYTES` = 2 GiB: the directory's total, with the least recently used out first, where use is a load or a write;
- `STORE_FREE_FLOOR_BYTES` = 5 GiB: no write while the volume has less free, read by `statfs`;
- `STORE_STOP_BOUND_MS` = 500.

A file the cap pushes out is deleted, and the deletion is counted.

### 6. Lifetime

**SB-14. A checkpoint is deleted when:**
- a load finds its transcript gone or replaced, fails its check (SB-9), or finds its owner does not match (SB-17);
- its transcript is bound to another app session (SB-17);
- the fs service notices its transcript left the listing (`FsService.forget`, a purge under SB-17);
- the sweep finds its transcript gone or replaced, its version stale, or the file unreadable;
- its session is forgotten (SB-15);
- the cap pushes it out (SI-3);
- SB-2 or SB-10 asks for it.

**SB-14a. The sweep.** It runs in the engine host's fs service, once after the service's first listing at start, then every 24 h on an unref'd timer while the engine host runs. It also removes temp files left by a crash or an abandoned write. A parked or stopped engine host sweeps at its next start. This bounds how long a checkpoint outlives its transcript, as the owner ruled: deleted as soon as the service notices, and within a day while MAWS runs.

**SB-15. Purge on forget.** `session.forget` is the engine host's erase behind "delete conversation" (`engine-host/ipc.ts`). It purges every checkpoint whose header names that app session (SB-17: the generation first, then the files and temp files). The purge happens before `session.forgotten` is emitted, beside the erase of the state file and the journal that `session.forget` already does. An erase that fails is logged and counted, and `session.forgotten` is still emitted, as the state file's erase is (2026-12-19). It is not left behind for good: the store records what it failed to erase as small 0600 tombstones in its directory, holding only digests of the owner and paths, never a path or an id, and retries it on every open and every sweep until the erase succeeds. A failed tombstone write is logged and counted too. *Why:* a forgotten session's transcript usually still exists, so the sweep's transcript-gone rule would never reach its checkpoints.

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

Each load whose first read ended is counted and listed under the parent's `wakes` line field as kind `load`. Its entry gives its role and its cause (`fast` or `checked`), and these figures, each reported separately:
- the check's milliseconds and bytes;
- the suffix's milliseconds and bytes;
- the prefix row reads the window needed;
- the time from the request to the first usable result, which is the window's commit for a follow that sends one, and the first complete answer for a quiet follow.

These are also counted:
- each load ended by a `store` read-again, and each checkpoint refused before a load, by its cause: a missing file, drift to another file, a shrink, a short read, a mismatch, an owner mismatch, a bad file;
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
- **Stage 2:** a second, lower budget for the dormant indexes that are cheap to show again (SI-5 below). Moving every dormant index to disk is not built: SI-5 says why.
- **Stage 3, not built here:**
  - loading a checkpoint in the other role, so that a resume's finished event-follow read serves the history follow after it (ticket 1176 item 2, the finished-read case);
  - ~~the fold-input version in place of the build identity (SB-6a)~~: dropped on its reading, SI-4 below.

  A resume during an unfinished read is item 2's own work: a cut at the read's next safe flush, handed to the successor in memory. Ticket 777's seam rule (S1) is still wanted, for the separate race recorded on ticket 1176.
- **SI-4. The build identity stays the version** (2026-12-22, dropping stage 3's fold-input version). *The idea:* hash only the code a checkpoint's meaning depends on (the follower, the mapping, the codecs, their readers and the outside answers the service injects), so that an update that leaves it alone keeps the store. *The reading*, over the 108 landings that touched the source from 2026-11-30 to 2026-12-22, each bundled before and after: 41 change the engine host's bundle, which is today's identity, and 12 change that narrower set. But an installed update carries several landings, so what counts is how many updates would keep the store:

  | Update every | Updates | Drop the store today | With the narrower hash | The same, leaving out the index's own four landings |
  |---|---|---|---|---|
  | day | 23 | 13 | 10 | 7 |
  | 2 days | 12 | 9 | 9 | 6 |
  | 3 days | 8 | 8 | 8 | 5 |

  *Why dropped:* even on the last column, which assumes the index work is over, most updates that drop the store today still would at two or three days apart. What a kept store saves is one first read of about a second for a very long session, once per update. In exchange, every later change to how transcripts are read would rest on the hash's list of inputs being complete, and a gap in that list shows old history silently. *Reconsider when* the mapping and the follower have gone several weeks without a change. If an update's first opens are ever a felt cost, the route that helps every update is to rebuild the recently used sessions' checkpoints while the host is idle; it needs no weaker version rule, and it costs one parse of each, which is why it is not built without evidence of the wait.
- **SI-5. A soft budget for what is cheap to show again** (2026-12-22, stage 2; amends the parent's B-11, IX-21 and IX-22). Two budgets are weighed on the same sum, the dormant history indexes' reports:
  - over `INDEX_SOFT_BUDGET_BYTES` (64 MiB), the least recently used dormant indexes go first among those whose next show would parse at most `INDEX_SOFT_PARSE_BYTES` (16 MiB);
  - if the rest is still over `INDEX_BUDGET_BYTES` (256 MiB, unchanged), the least recently used of any kind go, as before.

  *What a show would parse* is what the follow has read past the end of the checkpoint a cold open could load now, by the store's catalog. With no such checkpoint it is everything the follow has read. What was written after the follow slept is not counted, since a wake reads that too. The catalog is a hint: a load that then fails its check reads again from nothing, as any does (SB-18).

  *Why not one lower number.* A checkpoint is taken only at a first read's end (SB-1), so an index in memory is often ahead of its stored copy, and may have none: its session was short when it was first read, its fold was disqualified (SB-16), or its write was refused. A lower number for all would turn those switch backs into whole reads (about 2.0 s for 300 MiB) that do not happen today. The two that matter most are a session that grew long while the engine host stayed up, and one that has worked for a long time since it was resumed.

  *What it costs a person.* From stage 1's readings: a parse is about 6.6 ms per MiB, and a checked load of the 300 MiB session took 284 to 298 ms with 1 MiB to parse. With the full 16 MiB that is about 400 ms (an estimate), against about 41 ms from click to live from memory. It is paid by the least recently used sessions only, and only past 64 MiB. The rows drawn before stay on screen while the read runs, for the 16 transcripts last left (`DETACHED_KEPT`), and an empty pane shows its spinner after half a second (`QUIET_MS`). So the load itself shows no loading state up to about 400 MiB of transcript; past that, an empty pane may show the spinner briefly.

  *What it saves.* At most 192 MiB, and only when the unshown tabs' indexes pass 64 MiB: about 650 MiB of transcript as dense as the scene's. Below that nothing changes. 64 MiB holds two of the scene's 300 MiB sessions, or six of its 100 MiB ones. *Lost:* a lower soft budget, or every dormant index on disk. The scene's own dormant indexes sum to 30 to 40 MiB, about the 30 MiB floor under which the load work builds nothing. In exchange every switch back after the grace would cost a load's CPU (about 250 ms), and a rewrite of the checkpoint (27.5 MiB for the longest) whenever the transcript had grown.
- **Not the encoder's cost** (ticket 1176 item 3). That stays the cost of each transcript's one parse per build.
- **U-6** (the parent) no longer bears on correctness here, since the check is exact. Its finding could only argue for relaxing SB-9, and that goes back to the owner.

### Architectural notes and pitfalls (advisory)

- **E is not `core.offset`.** `consume` advances the offset past a partial line, which it keeps in `partial`. E is that offset minus the partial's length, and the restored core starts at E with no partial. The digest stops at E too, so it is updated with sealed lines, not with raw chunks.
- **The numbering is shared.** The follower and the index share one `UuidKeys` (M2b). Restore the keys first, then the rows and the index, which refer to them by number.
- **The service's per-follow workflow state** (`FollowEntry.workflows`, `workflowIds`) is not stored. A first read can take workflow progress mid-read (K-17), and SB-2 refuses any fold holding a service-appended occurrence, so a checkpoint never needs that state.
- **Mid-read workflow progress is a pre-existing exposure and out of scope.** A watcher or reconciliation sync that arrives during any first read delivers progress at the call, among the backfill's occurrences. This is today's behaviour for a cold read, and a load inherits it unchanged. Deferring progress to the end of a first read would need a sound end-of-read signal (`started` also resolves on an error or on interruptions running out). It would also need a catch-up that neither collapses snapshot updates nor reorders runs, which the reconciliation's catch-up does not give. That is a change of its own, beyond this work.
- **`FileReader.stat` answers the inode and size only** (`FsFileReader`, from `fstat` on the opened handle). The fast path and the drift check need the device, the birth time, and the modification and change times from that same `fstat`. So the reader's stat is widened, rather than paired with a second stat that could see another file.
- **The shadow switch** compares a follow's index with its own log. A loaded follow has no log for its prefix, so it never runs under the switch, and the shadow's eviction cycle stays a rebuild. Tests compare a load with a separate, fresh oracle follow.
- **A transcript being written during the load is the common case.** mawsd keeps sessions running across a relaunch. The load reads growth up to the cut as an append, and the follow's ordinary syncs read the rest (SB-18). Only a missing file, a replacement, a shrink, a short read or a mismatch ends the load through read-again.
- **One queue for the store.** Writes, purges and the sweep all touch files that a pending write may still rename into place, so they are serialised on the store's one queue (SB-17).

### Empirical unknowns

- **SU-1. Which digest, and what it adds to a first read.**
  - *Move (M1):* a bench on unit:darwin, in the pattern of `tail-first-bench.test.ts`. In one job, it runs the first read of the generated 300 MiB transcript with the digest off and with each option, and prints each ratio of medians without asserting on it. The options are the incremental `node:crypto` hashes (sha256, sha1, md5), plus `zlib.crc32` for reference only, since it is 32 bits.
  - *Bar, read by the spec's author at M1:* the digest adds at most 3% to the first read's median. The strongest function under the bar is chosen, with at least 64 bits. If none is under it, the author decides from the figures: for example, an option at its measured cost, or hashing sealed lines on a worker thread.
  - *Reading (2026-12-19, unit:darwin, run 50521568757 at `ae94abe31`, load 16.9, five interleaved rounds).* The whole-read figures (median of the first read with each digest, against off at 3391 ms) were inside the shared Mac's noise, so a digest-only arm was added: the same sealed-range hash calls over the same 300 MiB, without the fold, as a share of off's median.

    | Function | Bits | Hash median | Share | Whole-read ratio |
    |---|---|---|---|---|
    | crc32 | 32 | 24.5 ms | 0.7% | 1.12 |
    | sha1 | 160 | 182 ms | 5.4% | 1.06 |
    | sha256 | 256 | 219 ms | 6.4% | 1.06 |
    | md5 | 128 | 534 ms | 15.7% | 1.20 |

    No function of 64 bits or more was under 3%. The author chose CRC-32 and lowered the bit bar (SB-7 gives the reasons). Hashing on a worker thread was dropped, since it adds parts for nothing measurable.
- **SU-2. What a load and a write cost.**
  - *Estimate:* loading the 300 MiB session's index, about 30 MiB, takes 50 to 100 ms. That is a hypothesis about hydration alone. An uncached first window's rows took 32 to 81 ms in IX-25, and launch contention multiplied the tail's read in IX-32.
  - *Move:* a bench at M1 for hydration and encode, on unit:darwin, printed without a verdict. Then M4's measured readings, each part taken separately (Acceptance 5).
  - *Bar:* the author sets the bars at the reading, as U-2 was set in the parent.

## Acceptance & Verification

1. **A load equals a fresh first read.** A differential suite runs over the parent's fixtures and its generator:
   - Each transcript is cut at many points. At each cut it is read to the cut, checkpointed, encoded, decoded, and appended to.
   - The result is loaded and read to the end.
   - Every answer is compared with a fresh first read of the whole file, given the same outside answers. The answers compared are the newest window, the page before a cursor, `seek`, the seam, cron history, an agent's slice and bounded pages. Every sent event, batch and state is compared too.

   The generator's transcripts are under `STORE_MIN_BYTES`, so the suite sets a test-only minimum through M1's checkpoint options, in memory and with no store. It asserts that restores actually ran for both roles. Cuts refused on purpose (SB-2, SB-16) are counted apart from restores, so the suite cannot pass with no restore at all. It runs with `pnpm test src/engine-host/fs/index-store-differential.test.ts` (the file's name is advisory) and fails on any difference.
2. **Absence, failure and races are decided again, never replayed.** Unit tests show these cases:
   - A holder that exited while no follow existed gets its exit supplied by the load, as a fresh read supplies it.
   - A first read where an ancestor's re-read throws after a branch installed its leaf takes no checkpoint, then or later in that follow's life. The same holds for a read that came back short or empty and then found no file (`absent`), and for a start finished by `refoldHere` (SB-16).
   - No checkpoint is written for any SB-16 or SB-2 reason, and each is counted by its reason.
   - A `session.forget` or `FsService.forget` that lands while a read is still running, before its write is queued, leaves no checkpoint and no temp file once both finish. The late put is refused by the fence.
   - A transcript bound from app session A to app session B, by `bind` and by the scan's direct bind, loses every checkpoint it had, in every role. This holds when B then reopens one role, and when B reopens none. Forgetting B then leaves nothing for that transcript.
   - A writer that exits during a load reaches it with its re-fold, and a held branch in the suffix is resolved as in a cold read.
   - An index fault during a load's suffix takes IX-18's read again.
   - A transcript moved during a load is followed at its new path.
3. **Changes fail closed, and a load publishes nothing before its first read ends.** Unit tests cover each of these cases:
   - an unchanged file: the fast path, with no prefix check, no forward read of the prefix and no tail read;
   - a grown file: the check, then the suffix;
   - a replaced file, a shrunk file, and a reused inode with a new birth time;
   - an equal-length edit of a line without a uuid, and an equal-length edit of a line whose uuid repeats;
   - a file that grows during the load: the load goes on, and every appended byte is read once;
   - a fast load that moves E because the file grew during it, followed later by a checked load that hashes both segments;
   - the file replaced, or shrunk, during the check: it falls back cold;
   - workflow progress arriving during a first read: a load and a cold read deliver it the same way; after a `store` read-again, the new follow's first sync delivers the current progress once;
   - drift after a suffix page was already flushed: the load ends through read-again, and nothing it held is published;
   - before its check passes, a load reports only the empty `backfilling` state, with no chain length, leaf, gap or skipped lines from the checkpoint;
   - a fast load whose file is unchanged at S₀ but grows before the cut: it reads the growth to S₁ and moves E;
   - a store file replaced between the catalog's lookup and the read (SB-19);
   - a torn or truncated store file, and a wrong magic, format version or build identity.

   In each case the follow either ends the load through read-again with cause `store`, or ends a load whose check matched and that did not drift. Every answer then equals a fresh read of the file as it stands, and nothing about the load was published before its first read ended.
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
   - **A checked load.** A history checkpoint for the 300 MiB session is written to the store; the diagnostic waits on the write's report. A controlled, nonempty append then goes to its transcript, before the eviction cycle's quiet. The cycle's switch back must be a `load` with cause `checked`. The reader and its report (`test/support/load-release.ts`) must distinguish such a load from a backfill, and must check that exactly the appended bytes were parsed. The check, the suffix, the prefix row reads and the first usable result are reported separately. Under the shadow switch, and with the store off, the same cycle stays a `rebuild` with cause `eviction`.
   - **A fast load.** In the `eventFollow` step, a disk session reopened after its follow was let go is a `load` with cause `fast`. It must read no bytes to check its prefix, no forward bytes of the prefix, and no tail. The prefix row reads its window needs are reported separately. Its time runs to the window's commit, not to `started`.
   - **CPU per open.** For one session and one role in one run, the engine host's cumulative CPU (`process.cpuUsage`, or what the host can report) is measured around a cold open, from the open to its first usable result. It is measured first with the store on, then again with the store switched off. Writes are settled first, each open is isolated, and each store-on open is confirmed as a real load from its `load` entry. The switch is a runtime seam that exists only under `MAWS_E2E=1`, in the pattern of the eviction seam, and is never a setting. Launch CPU as a whole follows from this per-open figure and the opens a launch makes. No second launch is compared: a relaunch reseeds the scene, and the host samples only every few seconds.
   - **Write cost.** The encode on the queue and the write off it are reported for each checkpoint written.

   The spec's author sets the bars at the reading and records them here, with the figures.

   **The bars and the readings (the author's, set at run 1's reading, 2026-12-21).** Each run must meet every bar on its own; the verdict follows the worse run. The headroom is about 2x on purpose: the shared Mac's contention alone moved the old cold read from 2.0 to 2.8 s, and the bars exist to catch a load that has silently lost most of its gain (a hidden re-parse, a check that reads twice, an encode that grew), not to resolve tens of milliseconds. A missed bar goes back to the author before anything is recorded as passed. Both runs are `e2e:load-diag` on the measured head `596fa3879`, read by `scripts/index-reading.mjs`, which refused none of the five readings in either.

   | Reading | Bar | Run 1 (50747378561) | Run 2 (50756214182) |
   |---|---|---|---|
   | Checked load: first usable result | ≤ 600 ms, and ≤ 1/3 of the same run's store-off rebuild of that cycle | 283.5 ms; rebuild 1983 ms (0.14) | 297.6 ms; rebuild 1994 ms (0.15) |
   | Checked load: evidence | suffix parsed = bytes appended; prefix row reads reported; store-off stays a rebuild (eviction) | 1.01 MiB = 1.01 MiB appended; check 142.2 ms over 300.01 MiB; prefix rows 0.0 KiB; store-off a rebuild (eviction) | 1.01 MiB = 1.01 MiB appended; check 148.7 ms over 300.01 MiB; prefix rows 0.0 KiB; store-off a rebuild (eviction) |
   | Fast load: window commit | ≤ 250 ms, and ≤ 1/3 of the same step's cold-open median to following | 117.6 ms; cold median 1006 ms (0.12) | 118.1 ms; cold median 1041 ms (0.11) |
   | Fast load: evidence | no check bytes, no forward prefix bytes, no tail-first read | 0, 0, 0; prefix row reads 2.00 MiB | 0, 0, 0; prefix row reads 2.00 MiB |
   | CPU per open | store-on ≤ 1/3 of store-off | 249.8 ms vs 1385.8 ms (0.18) | 250.2 ms vs 1419.0 ms (0.18) |
   | Encode on the queue (300 MiB session) | ≤ 60 ms | 25.1 and 25.2 ms | 27.1 and 27.1 ms |
   | Write off the queue | reported, no bar | 35.6 to 84.7 ms (300 MiB); 7.9 to 44.0 ms (100 MiB) | 35.0 to 105.9 ms (300 MiB); 8.0 to 66.6 ms (100 MiB) |
   | Checkpoint size | ≤ 15% of its transcript's bytes | 27.45 to 27.55 MiB of 300.01 MiB (9.2%); 9.06 MiB of 100 MiB (9.1%) | the same sizes (9.2%; 9.1%) |

   **Verdict:** both runs meet every bar. Taking the worse run for each, the checked load is 0.15 of a rebuild, the fast load 0.12 of a cold open, and an open's CPU 0.18 of a read from nothing.

6. **No regression.** These gates stay green:
   - class 1a (`static,unit,probes`) for Acceptance 1 to 4, including the parent's index differentials, dormancy, first-window, reload and release-switch suites;
   - `e2e:desk-web`, and `e2e:load-counts` for the parent's shadow and release behaviour (the shadow excludes loads);
   - `e2e:load-diag` for every reading in Acceptance 5;
   - `unit:darwin` for the benches and the real exclusion mark.

   The other measured groups (`e2e:load`, `e2e:load-stress`, and the `e2e:load-ab*` groups, which need a peer build) are not required. M4's changes leave their paths unchanged.

7. **The soft budget (SI-5), measured in `e2e:load-diag`.** Which index goes is held by unit tests (`service-store.test.ts`, *the soft budget*). The scene's dormant indexes are under 64 MiB, so the budget itself drops nothing there; the eviction seam drops an index through the same path, and gives the two sides of the trade. The bars are proposed before the run:
   - *The delay.* `checkedLoad`'s click to live is at most 500 ms, the half second before a quiet spinner shows. Acceptance 5's bars hold again.
   - *The memory.* `memory.json`'s engine host at `index-dropped` holds at least 20 MiB less physical footprint than at `index-dormant` (the `late` readings, each after a forced collection), where the dropped index's own report is about 30 MiB. Under that, the budget bounds a report and not the memory, and SI-5 goes back to its author.
   - *Nothing else moved.* The five ordinary cycles are still hits, and the run's only evictions are the seam's.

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
- Restore a `ChainFollower` from it, with its `TranscriptIndex`, lookups and delivery state, and run SB-18's steps 1 to 3 on its queue: the empty report, the check and the cut.
- Compute the digest during the first read (SB-7) and widen the reader's stat (SB-8). SU-1's bench chooses the digest.

This proves Acceptance 1, and Acceptance 2's clean-pass and refusal cases, all in memory, with no disk. SU-2's bench prints the hydration and encode figures.

**Produces:**
- `FoldCheckpoint`: the decoded, in-memory checkpoint that a restore reads;
- `ChainFollowerOptions.checkpoint`: told inside the guard, on the queue, with either the encoded sections (SB-13's copy), E's stat fields and digest, or a refusal or disqualification reason;
- `FileReader.stat`, widened to SB-8's six fields from one `fstat`;
- `ChainFollowerOptions.resume`, and the matching option for the index: restore from a `FoldCheckpoint` and run SB-18's steps 1 to 3;
- `ChainFollowerOptions.storeFailed`: told once, with its cause, when a load drifts or fails its check, before anything derived from the checkpoint is reported (M3 routes it to `readAgain`);
- `encodeCheckpoint` / `decodeCheckpoint`: SB-12's sections, without the file's header and trailer;
- `PrefixDigest`: the chosen function and the segment list, with a load's suffix segment appended for its next checkpoint (SB-7);
- a test-only minimum in the checkpoint options, so the differential runs in memory on the generator's small transcripts (Acceptance 1).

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
  - `purgeTranscript(path)` and `purgeAppSession(appSessionId, paths)` move the generation first; the second purges by the header owner and by the given transcripts;
  - `rebound(batch)` takes a batch of transcript ids and their current owners and, on the queue, deletes every role of each transcript whose header owner differs (SB-17; as built, the catalog supplies each checkpoint's real path, so a bind before the first listing needs no path);
  - `sweep(exists)`;
  - `stop()` is bounded.
- `StoreHeader`: SB-12's header fields.

**Scope:** no follow. The sections are opaque.

### M3: the load path

**Goal.** Wire the service so that:
- the session's history follow and its event-delivering follow consult the store before their first read, in `quietFollow` and `followSession`, which are already asynchronous before `newFollow`;
- a load is a first read in the map that starts from a restored core: it reports empty until its check passes, takes the cut's second stat, and on drift or a failed check ends through `readAgain` with cause `store`, outside IX-18's and IX-35's bounds and with no second tail (SB-18);
- SI-2 decides the tail;
- checkpoints are written from `ChainFollowerOptions.checkpoint` under the read's generation;
- SB-10's follows delete their checkpoint and never load;
- `FsService.forget` purges by transcript;
- `bind`, and the scan's direct bind, call `rebound` for a transcript that moved to another app session (SB-17);
- the sweep's first run and its timer are wired (SB-14a);
- `session.forget` purges by owner and by the session's transcripts (SB-15, SB-17);
- the store's `stop` is called from the engine host's shutdown body (SB-13);
- §8's diagnostics are counted;
- the `MAWS_E2E=1` runtime seam switches the store off and on.

It proves Acceptance 2's absence and race cases, Acceptance 3, the service's part of Acceptance 4 (including SB-6a again, on the wired head), and Acceptance 6's class 1a, `e2e:desk-web` and `e2e:load-counts` gates. Acceptance 6's `e2e:load-diag` part waits for M4, which supplies the reader and the scene.

**Consumes:** M1's options (`checkpoint`, `resume`, `storeFailed`) and codec, and M2's `IndexStore`.

**Scope:** session transcripts only, and no wire change.

### M4: measured, then landing

**Goal.** Take Acceptance 5's readings on the measured lane, with bars the spec's author sets at the reading. If a bar is missed, the author decides, as with the parent's U-2. Then comes the whole-branch review at high, the retrospective, and the landing.

M4 adds what the readings need to the scene and the diagnostics:
- the written history checkpoint and its report;
- the controlled append before the eviction cycle's quiet;
- the `eventFollow` reopen after a release;
- the store's runtime seam;
- the per-open CPU reading;
- the reader's distinction between a load and a backfill (`test/support/load-release.ts`).

**Binding:** every scene and diagnostic change is additive, behind an option that only `e2e:load-diag` sets. With the option off, the scene, the diagnostics and the readers behave exactly as at the parent's pin, so the paths of `e2e:load`, `e2e:load-stress`, `e2e:load-counts` and `e2e:load-ab*` do not change.

## Outcomes & Retrospective

**Outcome.** Stage 1 is built as the spec describes. Acceptance 1 to 4 and 6 are met; Acceptance 5 is met on both `e2e:load-diag` runs at the measured head (the table under Acceptance 5): a cold open of the 300 MiB session after a 1 MiB append is usable in about 300 ms against a 2.0 s rebuild, a reopened 100 MiB session commits its window in about 118 ms against a 1.0 s cold open, and an open costs about 0.18 of the CPU of a read from nothing.

**What changed from the approved spec, and why** (each ruled by the design session and recorded where it applies):
- SB-17 became an owner check at commit. A generation moved at each detected ownership event kept leaving races for review to find, round after round; checking the binding table and the retiring set at the moment of commit closes the class instead of the instance.
- SU-1 chose CRC-32, lowering the earlier 64-bit bar: the digest guards against accidental drift, not an adversary (the file is the same user's), and CRC-32 costs 0.7% of an open where SHA-1 costs 5.4%.
- SB-11a gives each build its own directory and SB-13 stops the old host's store at the handover freeze, so two builds never write one file.
- The store's directory handling converged on one fs-error classifier and an lstat check of every operation's directories, after review kept finding an fs error read as "absent".
- The cold open's realpath is bounded at 500 ms. `e2e:load-counts` exposed the unbounded await; a timeout now reads cold under the lexical path and neither loads nor writes.

**Retrospective.**
- Recurring findings of one kind were a design signal each time: both redesigns above (the owner check, the error classifier) ended a review loop that patching had not.
- The measured lane decides acceptance here, and its availability (a runner offline, a booking that did not fire) set the track's pace more than the build did. Keeping the measured head frozen while readings were pending kept every reading valid without a rebook.
- Residue and the four shipped debt rows are listed in the report, `docs/doperpowers/specs/2026-12-19-stored-index-report.md`.
