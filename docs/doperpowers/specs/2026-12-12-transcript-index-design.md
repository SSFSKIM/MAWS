# Transcript index: a long session's history without its whole log (2026-12-12)

> **Ticket:** MAWS #1045, "switching back to a released session without rebuilding its history", taken out of board ticket #951 (performance under load). The owner's ruling of 2026-12-12 on the ticket is the approved design: a follow keeps an index of its event occurrences instead of the whole parsed log, in two stages (IX-2).
>
> **Root:** `docs/charter.md`, child C4 (filesystem state, index and replay). **Parent:** `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`. Its Design §9 sets the line this work answers (a switch back over 1 s for the scene's longest transcript), its DL-52 is the release this work changes, and its DL-62 is why a follow is no longer the only carrier of attention. **Parent pin:** the charter's blob `1c136539dc4fdce6053a3e24940412b9fd0cbe3a`, read at master `c4ceb2b467c8be253044bd6d64fea84a72fcc746`. Every statement below about what the code does was read at that commit and names its file and symbol.
>
> **Contracts that bind here:** D-1 (the engine is driven, never patched). D-12 and C4: the engine's on-disk sessions are the store and MAWS only reads them, so nothing is written beside a transcript; this work writes nothing anywhere. X1: every event, its id and its order stay as they are. X2: the IPC is unchanged and validated on both sides as before. C6's hydration (subscribe and buffer, apply the snapshot, drain by event id) is unchanged.
>
> **Branch:** `ux-wave/switch-back` for Stage 1. Stage 2 gets a branch of its own after Stage 1 has landed (Sequencing).
>
> **Record:** this spec keeps a Decision Log and a Surprises list, as its parent does, so the two cite each other in one form. Decisions are `IX-n`, binding rules `B-n`, unknowns `U-n`, surprises `S-n`.
>
> **Research:** a code map of the read path with three candidate designs, written 2026-12-12 at the pin and held with the ticket's session. Every finding this spec relies on is restated under "What is known" with the file it was read in. What the code did not bear out is under Surprises.

## Purpose

MAWS supervises many long Claude Code sessions. For each session whose history it serves, the engine host follows the transcript file and keeps every event it mapped from it in memory (the *log*), because every page of history is a slice of that array. A long session is therefore expensive twice:

- **While its history is held**, the log is most of the engine host's heap: 380.2 of 433.4 MiB in the load scene (parent DL-52).
- **Once it is let go**, which the parent's M12 does two minutes after the session leaves the screen, coming back reads the whole transcript again before the page above the live stream can be placed: 1.6 to 1.8 s for the scene's 300 MiB transcript, against a line of 1 s (parent Design §9). The person sees a loading state on a session they only looked away from.

After this work a follow keeps an *index* in place of the log: for each event it delivered, where in the file its content sits, and the little of it the file does not hold. A page is read from the byte ranges of its own rows when it is asked for, with a small cache in front. The index costs a small part of what the log costs, so both problems go: a switch back answers from the index without reading the transcript again, and the memory a long session takes grows with its index, not with its content.

It lands in two stages, each a landing of its own:

- **Stage 1, quiet follows.** A released follow keeps its index. Switching back, and the page above the live stream, are answered from it. The person sees no loading state on the switch back, and scrolling up reads only the next page.
- **Stage 2, every follow.** A follow that is shown, and a follow that sends events, hold an index and no log. Who receives events, and which events, does not change.

Stage 1 spends memory to buy the switch: a released session keeps its index where today it keeps nothing. Stage 2 is where memory falls. Keeping the index across restarts (a storage tier) is deferred and is not part of this work.

**To see it working.** Stage 1: open a long session MAWS runs, show another tab for more than two minutes, switch back. The transcript is there as on any tab switch, and scrolling up loads the next page at once. `e2e:load-diag`'s `followRelease` step says each switch back was an index hit and how many bytes it read. Stage 2: the same step's heap owners list no follow holding its transcript.

## Progress

- [x] (2026-12-12) The owner's ruling on the ticket: the index, staged (IX-2).
- [x] (2026-12-12) The read path read at the pin against the research map; what differed is S-1 to S-10.
- [ ] Spec review (IX-1): one independent read of the architecture, then of the execution section's buildability.
- [x] (2026-12-12) F-1 and F-2 ruled by the spec's author (IX-11, IX-12). F-1's values are set at M1, from its counted figures.
- [ ] M1: the index built beside the log, proven equal in shadow, and measured. U-1, U-2 and U-6 answered; the budget set.
- [ ] M2: release keeps the index; the switch back and older pages are answered from it.
- [ ] M3: Stage 1 on the measured lane; its review; its landing.
- [ ] M4: no follow holds a log.
- [ ] M5: Stage 2 on the measured lane; its review; its landing.

## Terms

- **Follow:** one transcript file read and kept current by the engine host (`src/engine-host/fs/follow.ts`, over `ChainFollower` in `chain-follower.ts`). A **quiet follow** is of a session MAWS's own engine writes; it serves only older pages and sends nothing. An **event-delivering follow** sends `session.eventBatch` and `fs.followState`: a session written elsewhere, or an agent's transcript.
- **Log:** a follow's array of every event it delivered (`Follow.delivered`).
- **Row:** a transcript line that carries a uuid. The resolver keeps a payload-free skeleton of each, with its byte range (`Skeleton` in `chain-follower.ts`).
- **Occurrence:** one delivered event at its place in the log. A record delivered again (a rewind's continuation, a branch flip, a reload) makes new occurrences under ids that carry its delivery count (`occurrenceId`).
- **Index:** the rows, the occurrences and the lookups over them. No event payload.
- **Form:** what the index keeps of one occurrence's event (Design §3).
- **Placement:** deciding which occurrences an answer holds: a window's start, a cursor's place, the seam, a jump's position.
- **Materialise:** rebuild an occurrence's event from its form and its row's bytes.
- **Dormant:** a released follow that keeps its index. **Wake:** bringing it back.
- **Oracle:** today's whole-log `Follow`, kept as the reference the index is compared with.
- **Shown, interest, measured lane, counted and sampled metric:** as the parent's Terms define them. The measured lane is reached only through `scripts/ci-gate.sh`.

## What is known

[C] read in the code at the pin. [M] measured, from the parent.

- **K-1 [C] Every answer is cut from the log.** `Follow.snapshot` slices `delivered`; `historyWindowStart`, `soughtIn` and `cronHistoryOf` (`src/shared/graph/history-window.ts`), `agentSlice`, `seamCursor` and `tailWindow` (`follow.ts`) place the cut. `cronHistoryOf` and `agentSlice` scan the whole log on every call, and `soughtIn` and `seamCursor` scan it from its start.
- **K-2 [C] A second array holds the same events.** `ChainFollower.delivered` is read only by `materialized()`, which no production code calls.
- **K-3 [C] Rows already carry byte ranges and are already re-read by range.** `Skeleton.offset` and `length`; `FollowerCore.reemit` re-reads a line and accepts it when it parses and carries the row's uuid.
- **K-4 [C] Some events have no row.** Anchors (`anchor:<offset>`), branch notices and retractions, unknown lines without a uuid (`line:<offset>`), a reload's retraction, the supplied exit of a gone process, and events the service adds beside the transcript (`Follow.deliver`, a workflow run's progress).
- **K-5 [C] The mapping depends on what came before and on the outside.** `BackfillContext` (`backfill.ts`) has two dozen fields: a held record that may be MAWS's ring, words waiting for a turn, held approvals, the open round, bridge rows, notification and agent bookkeeping, the last timestamp. It asks the subagent lookup, and the resolver asks the holder registry and record ownership. Their answers change with time, so two folds of one file can differ.
- **K-6 [C] Delivery decides too.** `ChainFollower.deliver` sends `session.started` once and rewrites ids by delivery count.
- **K-7 [C] The log only grows, and a reload keeps it.** `ChainFollower.reload` reads the file into a fresh core, then delivers one retraction and the records not delivered before. Nothing already delivered is removed or changed.
- **K-8 [C] Release drops everything.** `FsService.releaseUnwanted` calls `drop`, which calls `Follow.stop`; the arrays are cleared and `ChainFollower.stop` replaces the core. A quiet follow is wanted while shown, any other while in interest; the grace is `FOLLOW_RELEASE_MS`. `quietReleased` follows the session again when it is shown.
- **K-9 [C] The seam waits for the whole read.** `FsService.seamOf` takes the quiet follow and waits `SNAPSHOT_WAIT_MS` for its backfill; unfinished, it answers `SEAM_READING`, which `src/engine-host/ipc.ts` turns into a cursor the pager asks again.
- **K-10 [C] A holder's going is told once, to the follows in the service's map** (the `HolderRegistry` callback in `FsService`'s constructor: `refold` or `poke`).
- **K-11 [C] `Follow.snapshot` is synchronous.** Its callers in `service.ts` (`snapshotOf`, and the answer `tailOrFull` is given) call it after their waits, and both already return promises.
- **K-12 [C] Every byte is read through `FileReader`.** `FsServiceOptions.openReader` lets a test count the reads. `FsFileReader` holds no descriptor between reads and answers no bytes when the opened file is another inode.
- **K-13 [C] The diagnostic waits for a read-through after every switch back** (`readThrough` in `e2e/support/load-diag.ts`, 180 s). With an index there is none.
- **K-14 [C] A cold open is not this work's.** A session nothing follows yet answers its newest window from the file's end (`tail-first.ts`) while the first read runs.
- **K-15 [M] The numbers.** The switch back: 1.6 to 1.8 s for the 300 MiB transcript (parent Progress, M12). The follows: 380.2 of 433.4 MiB. A followed transcript holds 0.25 to 1 MB of heap per MB of JSONL (`service.ts`, beside `FOLLOW_RELEASE_MS`).

## Design

### 1. What a follow holds

| | Today | After Stage 1 | After Stage 2 |
|---|---|---|---|
| Quiet follow, shown, never released | log | log and index | index |
| Quiet follow, released, session still in a tab | nothing | index (dormant) | index (dormant) |
| Quiet follow, shown again after a release | log, read again | index | index |
| Event-delivering follow (in interest) | log | log | index |
| Any follow whose session left interest | nothing | nothing | nothing |

In Stage 1 the index is built at every quiet follow's first read, but a follow answers from it only after its first release (IX-5). Until then its log answers as today, and the index rides beside it, which is what lets the two be compared on real reads.

An index lives exactly as long as its session is in interest. Only a quiet follow is ever dormant; the release of event-delivering follows is as the parent left it (IX-6).

**B-13. What a follow sends is unchanged.** An index-backed follow sends the events the resolver handed it, before they are encoded: the same events, ids, order, batch bounds (`BATCH_EVENTS`) and states as the oracle. The attention service, the owner channel and the index's summaries read what they read today.

### 2. The index

Three parts, all in the engine host's memory, none written anywhere:

- **Rows:** the resolver's skeletons, as today, each with one more fact: a fingerprint of its line's bytes (B-8).
- **Occurrences:** one entry per delivered event, in delivery order. Each names its source row, or none (K-4), and holds its form and its placement fields. The table only grows, as the log does (K-7).
- **Lookups:** what today's whole-log scans compute, kept so that no answer needs the payload to be placed: an id's position, a message's first position, and whatever else §4's functions read.

The resolver's own state (chain, emitted set, delivery counts, rewind, the read cursor and partial line, the mapping context) stays with the index, so a dormant follow can read on from where it stopped.

### 3. How a page is rebuilt to equal today's

This is the centre of the design. A page is not a parse of its lines: K-5 and K-6 put decisions into every event that no line holds.

**The target.** For any sequence of file states, pokes and outside answers, every answer of an index-backed follow is, as JSON text, identical to the answer of today's `Follow` kept alive since the same first read (IX-3). The target is not a second fold of the file: by K-5 a second fold can differ from the first, and today's release-and-read-again already shows the person a second fold. The index does better than that: it preserves the first.

**What is recorded when an event is delivered.** Every decision is one of two kinds:

- *Whether, where and under what id an event exists.* The ring that turned out to be a person's message, the notification already seen, the start sent once, the record delivered a second time, the exit supplied, the retraction a reload made. These are recorded by the occurrence table itself: an event that was not delivered has no occurrence, and one that was sits at its position.
- *What an event says.* Recorded in its form.

**The form.** When an event is delivered, with its source line's parsed record still in hand, the encoder walks the event's values and sorts each into one of two places:

- **Left to the line.** The value is recorded as a place in the line's parse (or as a named pure function of values there and of the occurrence's own fields, which is how the three id forms are kept).
- **Kept in the form.** The value is stored as it is.

**B-1. Two inputs.** Materialising an occurrence reads its form and the parse of its source row's bytes by the follower's own line parser (`parseLine`: leading NULs, JSON, the record schema). Nothing else: not the mapping, not its context, not the resolver, not a lookup, not a clock.

**B-2. Proof by comparison.** A value is left to the line only if the encoder, at that moment, compared it with what the line's parse holds at that place and found them equal: the same object, or an equal string, number, boolean or null. No rule of the form "an event of this kind takes this field from that path" exists. The encoder knows nothing about event kinds.

**B-3. Kept otherwise.** Anything not proven equal is kept in the form, exactly. So is the whole event of an occurrence with no row. These bytes are counted (`literal` in §8).

**B-4. Identical text.** A materialised event serialises to the same JSON text as the delivered one, key order included, so sizes, transport bounds and the differential checks compare text.

What this buys: the encoder and decoder are a pair with one property, *decode(encode(event, record), record) equals event*, that holds or fails without reference to the mapping. A mapping branch no fixture covers cannot produce a wrong page. It can only produce a larger form, which the literal count shows. The mapping is edited often, and no edit to it can break the index.

**What is re-derived from bytes,** then, is exactly the set of values B-2 proved present: in practice message text, tool input, tool output and content blocks, which are nearly all of a transcript's weight.

| Decision (K-5, K-6) | Where its result lives |
|---|---|
| A held record decided later (the ring) | The events sit where they were delivered. Their source row is the later record's; what came from the held record is not in that line, so it is kept in the form. |
| A timestamp inherited from an earlier record | `at` is kept in the form when the line has none; left to the line when it equals the line's. |
| Held approvals, waiting words, bridge rows, a steer's placement | Each produced event is an occurrence at its delivered place; words from another row are kept in the form. |
| A subagent's start (its meta read from a sidecar, perhaps late) | Present or absent as delivered; the meta's values are kept in the form. |
| A notification already mapped | No occurrence. |
| Ids on a second delivery; `session.started` once | The id is the event's own value, recorded like any other; the absent start has no occurrence. |
| Boundaries, notices, the supplied exit, a reload's retraction, workflow progress | No row: kept whole. |

### 4. Answering without the log

Placement must not need payload, or the seam and the switch back would read the file.

**B-5. Placement reads fields, not forms.** Each placement function reads the fields it reads today, from index fields filled by reading them off the delivered event at encode time with the same accessors (`messageOf`, `ofMessage`). At the pin those are: `kind`, `id`, `seq`, `at`, `agentId`, `parentToolUseId`, `taskId`, `toolUseId`, `toolName`, `messageUuid`, a turn's `userMessageUuid`, a rewind's `targetMessageUuid`, a retraction's `retractedMessageUuids` and a block's `supersedes`. The placement code is given a type that exposes these and nothing else, so a new read is a compile error until its field is indexed.

**B-6. Sizes are today's.** An occurrence's size is `eventBytes` or `eventUtf8Bytes` of its materialised event, measured when a placement first needs it and kept with the occurrence.

| Answer | Placed from | Payload read |
|---|---|---|
| The seam (`seamCursor`) | a message's first position, over the launch's uuids | none |
| A cursor's place; an unknown cursor | the id lookup | none |
| The page before a cursor; the newest window | kinds and sizes, backward from the cursor | the page's own rows |
| `seek` (`soughtIn`) | a message's first position | none |
| Cron history (`cronHistoryOf`) | fields | the calls it returns |
| An agent's slice (`agentSlice`) | fields and sizes | the slice |
| A bounded page (`maxBytes`), `omitted` | UTF-8 sizes | the page's own rows |
| The seam's closing exit (`seamExit`) | the last occurrence's `kind`, `id`, `at` | none |

Every shape, cursor, bound and flag of `HistoryPage` is unchanged: the newest window, `before` exclusive, `earlier`, an unknown cursor refused, an empty incomplete page before the read is through, the 2 MiB soft and 16 MiB hard budgets, whole turns, a rewind's target pulled in, `sought`, cron history on the newest window only within 256 KiB, the seam's inclusive cursor and its exit.

### 5. Reading a page

An answer is placed (§4), then its occurrences are materialised: the rows they name are read by range through the follow's `FileReader`, each is checked (B-8) and parsed once, and each event is rebuilt from its form.

**B-7. One way in, nothing out.** Every byte is read through `FileReader`, so a counting reader sees all of it. Nothing is written: not beside the transcript (D-12, C4), not in MAWS's own store.

**The cache.** Materialised events are kept in one byte-capped cache for the whole engine host, least recently used out first, counted by `eventBytes`. A follow that is not dormant puts the events it delivers into it as they pass, so the newest window and the first older page are usually there. A dormant follow's entries are dropped at its release. The cache is never the truth: every answer is the same with the cache at zero.

### 6. States, transitions and order

A follow's states, beside today's `backfilling`, `following`, `reloading`, `stopped` and `error`:

| State | Holds | Reads the file on a poke | Answers |
|---|---|---|---|
| reading (the first read) | the index, growing | yes | not ready |
| following | the index (Stage 1, before a first release: the log too) | yes | from the log if it has one, else the index |
| reloading | the index | the reload's own read | from the log if it has one; else not ready |
| dormant (quiet only) | the index; no log, no cache entries | no | a request wakes it |
| stopped | nothing | no | as a stopped follow answers today |

"Not ready" is one of the three shapes that exist today and nothing new (B-12).

| Event | From → to | What happens |
|---|---|---|
| The first read ends | reading → following | as today |
| Release: quiet, unshown for the grace, session still in interest | following → dormant | The log (if any) and the cache entries go. The index and the resolver's state stay. Nothing is sent. |
| Release with the session out of interest; unbind, rebind, `fs.unfollow`, host stop; interest lost while dormant | any → stopped | as today; the index goes |
| Wake: the session is shown again, or any read names the follow | dormant → following | One stat. Same inode and no smaller than the cursor: the appended bytes are read through the same resolver. Otherwise a reload (§7). Then what holder changes left owed. |
| A holder change while dormant | dormant | Recorded as owed; no read. Performed at wake before any answer (K-10: it is told once). |
| A poke or a page read finds the file replaced, shrunk or changed; a re-fold of a held branch | following → reloading → following | §7 |
| The budget is passed | dormant → stopped | §8; counted and logged |

**Order.**

- Rows and occurrences change only on the follower's serial queue, as the resolver's state does today. Release and wake run on that queue.
- An answer is cut when its request is taken: its end and the occurrence count are fixed then. What is appended after is not in it, as with today's synchronous cut.
- Materialising runs off the queue, so an older page does not wait for a long catch-up. A reload that swaps the rows under a page read in flight is noticed when the read ends (the rows' epoch moved), and the read is done again once.
- A request that finds the follow dormant wakes it and waits as a request waits for a first read: `SNAPSHOT_WAIT_MS`, then a not-ready answer.

**B-12. No new shapes, no wire change.** While a follow is reading, waking or reloading without a log, a page before a cursor is the empty incomplete page that names the same cursor, a newest window is the empty incomplete page, and the seam is `SEAM_READING`. A cursor the index does not hold is `UNKNOWN_CURSOR`. `session.events`, `session.eventBatch`, `fs.followState` and `host.interest` keep their schemas, and the wire's minor is not raised. No cursor carries a byte offset that it does not carry today (S-9).

**B-10. Dormant means idle.** A dormant follow is not poked by the watcher or the stat timer, and does not keep that timer armed. Its cost while unshown is its index's memory and nothing else (IX-7).

### 7. When the file is not append-only

**The assumption.** For one inode, the bytes below the follow's read cursor do not change while the file's size stays at or above the cursor. The engine appends; what rewrites a transcript (the resolver's own list: garbage collection, a removed record, hydration, relocation) replaces the file or shortens it. Today's follow rests on the same assumption (K-3). U-6 checks it against the pinned engine.

**B-8. A row is verified before it is used.** Each row records a fingerprint over its whole line when it is first read. A row re-read for a page must have its recorded length, parse, carry its uuid and match its fingerprint. If any of these fails, the assumption has failed: no value is taken from that read, no page is built from it, and the follow reloads.

| What happened | Noticed | What follows |
|---|---|---|
| Appended | the next poke, or the wake's stat | The suffix is read through the same resolver. The index grows. |
| Replaced (another inode) | the stat | Reload |
| Shrunk below the cursor | the stat | Reload |
| Rewritten under the same inode, no smaller | not by a stat; by B-8 when a changed row is read | Reload. Until then the placement fields of changed rows are the old content's, as today's log keeps the old content until the follow is made again. |
| A read cut short or answered by another file | the read | Reload |
| A held branch folded in (`refold`) | the registry's call, or owed at wake | Reload, as today |

**B-9. A reload keeps the log whole.** As today (K-7), a reload reads the file into a fresh core, sends one retraction and the records not delivered before, and removes nothing. The occurrence table keeps every earlier occurrence at its position under its id. Each is pointed, by its source row's uuid, at that row in the fresh read:

- The fresh row has the same fingerprint: the occurrence materialises exactly as before, from the row's new range.
- The row is gone, or its bytes differ: the occurrence is **lost**. Its content exists nowhere. It keeps its position, so cursors and counts hold, and it is left out of every page and counted. A row rewritten under its own uuid is in this case too: its earlier events are lost and, as today, the reload does not deliver the row again, so pages lack it until the follow is made again (U-6 says whether the engine ever does this).

Losing those events is the one place an index-backed follow answers differently from the oracle, and it cannot be otherwise without holding payload (IX-8). What the person sees is what a restart shows today: the history the file now holds.

A reload is a whole read, and the only one. The diagnostics name it a rebuild, with its cause (§10).

### 8. Memory: the model and the budget

**The model.** An index's bytes are

    R × r  +  E × e  +  literal  +  dictionaries

with R rows at r bytes each, E occurrences at e bytes each without their literals, the literal bytes of B-3, and dictionaries (paths, shapes, shared strings) that grow with a transcript's variety and not its length.

**Planning figures, none measured.** The scene's 300 MiB transcript is dense: no record the follower skips, four rows and six events to a turn of about 6 KB, so roughly 200,000 rows and 300,000 events. A row as the resolver keeps it today is one object of two dozen fields with its strings and its entries in a map and two sets, perhaps 300 B; packed into columns, about 64 B. An occurrence packed is 32 to 48 B. That puts the scene's index near 70 MiB with rows as they are and near 25 MiB with rows packed, against a log of up to 300 MiB (K-15). A real transcript has far fewer rows per megabyte: the record types the follower skips unparsed were two thirds of one real transcript's bytes (`chain-follower.ts`, above `skipped`). **The rows, not the occurrences, are the larger term unless they are packed** (S-3).

**M1 replaces these figures** with counted ones (U-1) and sets the two limits below from them. Until then the code carries the planning values, so nothing is unset:

- `INDEX_BUDGET_BYTES`, planning value 256 MiB: the most that dormant indexes together may hold.
- `PAGE_CACHE_BYTES`, planning value 32 MiB: the cache's cap. It must stay at or above one hard window (16 MiB).

**The rule for packing rows.** If M1 reads the scene transcript's dormant index above one fifth of the heap its log held in the same run, packing the row table is part of M4. Under that, it is a line in the tech-debt tracker. One fifth is where the scene's follows would hold about 75 MiB in place of 380. Both the fraction and the budget's value are open as F-1.

**B-11. An index is never dropped silently.**

- Only a dormant index is ever dropped for the budget, least recently used first. The index of a follow that is reading, following or reloading is never dropped.
- Each drop is counted, and logged with the session's tag and the bytes freed. The follow is stopped as a release stops one today, so the next show reads the transcript again and the diagnostics call that a rebuild caused by eviction.
- Over the budget with nothing dormant, nothing is dropped; the excess is counted.

**B-16. An index accounts for itself.** It reports its bytes by the model's four terms, exactly for what it holds in buffers and by a stated per-entry figure for what it holds as objects. M1 checks the report against the heap owners' reading of the same follow; a report that is off by more than a fifth is a defect in the report.

### 9. Proof before any path switches

**B-14. The oracle stays.** Today's whole-log `Follow` is the reference. Through Stage 1 it is also production code (a follow before its first release, and every event-delivering follow). After Stage 2 it lives as test support only: no production module imports it, and a test asserts that.

**The shadow check.** A follow in shadow keeps both the log and the index, computes every answer both ways and compares their JSON text: pages, the seam, `seek`, cron history, agent slices, first events, the tail window, and in Stage 2 every batch and state it sends. With the check on, each occurrence is also decoded at encode time against the line in hand and compared with the delivered event. A difference throws in a unit test. In an app launch it is counted and logged by kind and id only (B-17), and the log's answer is served.

**B-15. The shadow switch is a test's.** `MAWS_E2E_FOLLOW_SHADOW=1`, read under `MAWS_E2E=1` only and never a setting, by the rule and the test that `MAWS_E2E_FOLLOW_RELEASE_MS` has (`release-switch.test.ts`). It doubles a follow's memory and adds to its reads, so no measured run sets it.

**The differential suite** drives the index and the oracle over the same bytes, pokes and outside answers, and walks every answer at three window budgets, with the cache at zero and at its cap. Its cases:

- Framing: a UTF-8 character split across two reads; a torn last line completed later; leading NULs; a line over the 8 MiB deferral; an event alone over the hard cap.
- The chain: gaps, sidechains, compaction boundaries, anchored, unanchored and terminal rewinds with their continuations, branch flips, a held branch and its re-fold, records delivered a second and third time.
- The mapping's context: the ring held and decided both ways, waiting words, held approvals, bridge rows and their mirror lines, a subagent whose meta arrives late, a notification seen twice, a record with no timestamp.
- Outside the file: the supplied exit and its re-arming, workflow progress beside the transcript, holder changes while dormant.
- The file: appends while dormant, replacement, shrink, a rewrite under the same inode with rows removed and with rows changed (B-9's lost set is asserted), a read cut short.
- Readers: two clients paging one follow; a page read across a reload; a request that wakes a dormant follow; a release during a page read.
- Shapes: `before`, `seek` in each of its four standings, the seam with and without a message before it, the seam's last row over the bound, `maxBytes` with `omitted`, cron history, an agent's slice, a tail-first follow from `startAt`, an agent's own transcript.
- Every recorded transcript under `test/fixtures/transcripts/`, whole and appended in seeded random pieces.
- A seeded generator of line sequences and poke schedules, as a property test of the whole walk; and of the encoder and decoder alone (B-1 to B-4) over arbitrary event and record trees.

**Sequence.** M1 builds the index and runs it only in shadow. No answer is served from it until the suite is green and U-3's list is closed. M2 then switches the released path.

### 10. Diagnostics

The engine host's probe entries (`lineEntry` and `count` in `src/shared/perf/counters.ts`, written under `probing()`), read by `test/support/load-release.ts` and `e2e/support/load-diag.ts`:

- A new entry list, `wakes`: `{ session, at, ms, kind, cause, bytesRead }`. `kind` is `hit` (the file had not changed; no bytes read), `caught-up` (only appended bytes read) or `rebuild` (a reload). `cause` is null, or one of `replaced`, `shrunk`, `changed`, `interrupted`, `refold`.
- `reads` entries gain `bytesRead` (the bytes read from the file to answer) and `from` (`log`, `index` or `cache`).
- `releases` entries gain `kept` (the index's bytes by the model's four terms, and R and E), or null when the follow was stopped. A new list, `evictions`: `{ session, at, bytes }`.
- Counters: `fs.index.wake.hit`, `.caughtUp`, `.rebuild`, `fs.index.bytesRead`, `fs.index.evicted`, `fs.index.lost`, `fs.index.overBudget`, `fs.index.shadowDiff`.

`load-release.ts` learns: `readyAfter(lines, session, since)`, the first wake or read-through of the session's quiet follow after a moment, as `{ how: 'hit' | 'caught-up' | 'rebuild', cause, ms, bytesRead, pid }` (a fresh follow's `backfills` entry is a rebuild whose cause is the eviction or release before it); the switch-back summary carries `how` and `bytesRead` per switch; `FOLLOW_CLASSES` gains the index's and the cache's class names, so the owners' rows name them.

`load-diag.ts`'s `followRelease` learns: it waits for `readyAfter` where it waits for a read-through (K-13: unchanged, it would time out on the first switch back). An ordinary cycle whose switch back is a rebuild is invalid and says why, so a fall back to reading again can never pass as a switch. It writes the kept index's bytes after each release and each switch's bytes read.

**B-17. Names and sizes only.** Entries and logs carry names, session tags of the test launch, kinds, ids, times and sizes; never a transcript's text (parent DL-12).

### 11. Scope: what this does not touch

- **No stored index.** Nothing survives the engine host. A storage tier is a later design (IX-2).
- **No change to who is released.** Event-delivering follows are held for the whole interest, as parent DL-52 left them. DL-62 removed two reasons for that; checking the remaining readers of `session.eventBatch` and releasing them is separate work.
- **No change to the mapping or the resolver's decisions.** `backfill.ts` and the chain logic in `chain-follower.ts` keep their behaviour; the index observes what they deliver. Packing the row table changes how rows are held, not what the resolver decides.
- **No change to a cold open.** Tail-first (`tail-first.ts`) and its ladder stay; with no stored index, a first open still reads the file once.
- **No wire, schema or renderer change** (B-12). If M4's reload case (Pitfalls) shows a reader left waiting, the fix is in the engine host.
- **Not the live stream's ring or journal** (`session-stream.ts`), **the replay sources, or the search worker** (`search-text.ts`).
- **Not the parent spec.** Its pointer to this one is its author's to add.

### Open forks

Both were ruled on 2026-12-12 (IX-11, IX-12). The forks are kept as they were written, so the rulings can be read against them.

- **F-1. How much memory unshown sessions may hold.** The parent's M12 gave a released session's memory back whole, and the person paid with a loading state. Stage 1 reverses that trade: a released session in a tab keeps its index (by the planning figures, 25 to 70 MiB for the scene's longest). `INDEX_BUDGET_BYTES` is where the trade turns back: above it the oldest dormant index is dropped and that session's next switch back is a loading state again. The value, and the fraction in the packing rule, weigh memory against how often a person meets that state. *Default:* 256 MiB and one fifth, until M1's readings are in front of whoever rules.
- **F-2. Events whose transcript lines the engine removed or rewrote** (B-9). Today such events stay in older pages until the follow is made again, because the log still holds them. An index cannot hold them, so they leave the pages at the reload. X1 binds every event, id and order; this is the one place a page differs. *Default:* B-9 as written, since the only alternative is to hold payload for rows already delivered, which the ruling of IX-2 excludes. It needs a yes from the spec's author, and a dated entry in the charter if they read it as a change to X1.

### Notes and pitfalls (advisory)

Provisional; the executor revises them on contact with the code.

- **Where encoding happens.** `FollowerCore.emit` has the record and the events together; `ChainFollower.deliver` assigns the final id and drops a second `session.started`. The form must describe the event as delivered, so either encode in `deliver` with the record carried on `Produced`, or encode in `emit` and adjust the id in `deliver`.
- **Matching depth is the dial** between first-read time and bytes per occurrence (U-2). Whole subtrees by identity first (a tool's `input`, a content block: the mapping passes most through untouched), then long strings by value, then short leaves. Stopping early costs literal bytes and is still exact.
- **An id lookup need not be a map of id strings.** That map alone would be tens of MiB for the scene. Ids have three forms over a row's uuid, a delivery count and an ordinal; a row can hold the position of each of its deliveries.
- **The first message position per uuid** answers both the seam and `seek`. Most message uuids are row uuids; the rest (a queued prompt's `source_uuid`) need a small map of their own.
- **Sizes stay lazy** to keep the first read at today's cost; measuring every event at encode time is a `JSON.stringify` of the whole transcript. Placing a window then materialises backward in steps until it is placed.
- **Coalesce a page's row ranges into few reads.** `FsFileReader.read` opens, stats and closes on every call, and a real transcript's rows are spread among skipped records.
- **Wake reads no agent listing unless it has a suffix to map.** `quietFollow` brings the listing up to date before a first read. On an unchanged file a wake maps nothing, so that wait would buy nothing and sit on the switch back.
- **The holder callback and the two timers iterate `follows`.** A dormant entry that stays in that map must be skipped by the pokes and must record the callback as owed.
- **`ChainFollower.delivered` and `materialized()`** hold a second reference to every event (K-2). Tests read them; production does not.
- **Stage 2, the first window.** `Follow` sends the newest window when the backfill ends (`emitBatches` of a slice of the log). Index-backed, that is a page; keeping the first read's tail in the cache makes it cost no second read.
- **Stage 2, a newest-window read during a long reload.** Today the log answers it. Index-backed it is not ready (B-12), and a reload sends no first window again. `fs.followState`'s `following` after the reload is what a waiting reader has to act on. `src/renderer/src/transcript/source/ipc.ts` has a path that reads again on that state (`eventsOnceKnown`); whether it covers this case is not established. Settle it with a test before event-delivering follows switch (acceptance 9).
- **Stage 2, events with no row keep growing.** Workflow progress is kept whole (K-4), as the log keeps it today; U-5 sizes it.
- **A reload's fresh run maps every record and delivers few.** Encode what is delivered, not what is mapped: carry the form on `Produced` and drop the rest, or re-read the delivered rows by range.
- **A tail-first follow** is a quiet `Follow` that lives for one read. After Stage 2 it is index-backed like any other; `mapTail` reads only `kind`, `toolUseId` and `at` from its log, which are placement fields.

### Empirical unknowns

Each is delegated to the milestone named, with the move that resolves it. Verdicts are written back here.

- **U-1. The index's size.** r, e, the literal share and the dictionaries, per row and per event. *Move (M1):* a counted reading of the index's own report over the scene's generator (`test/support/load-transcript.ts`, at a size the pool runs; the per-row figures do not depend on length) and over every recorded fixture; then the heap owners' reading of the scene's 300 MiB follow on the measured lane, which checks the report (B-16). *Decides:* the two limits, and the packing rule's outcome.
- **U-2. The first read's cost.** Encoding and fingerprinting ride on a cold read. *Move (M1):* a bench in the pattern of `tail-first-bench.test.ts` (a measured bound, in `unit:darwin`): the first read-through of a generated 300 MB transcript with the index on and off, in one job, so its figure is a ratio. The absolute time is the `backfills` entry of the scene's 300 MiB session in `e2e:load-diag` on the measured lane. *Bar:* no more than a quarter slower, and under `SNAPSHOT_WAIT_MS` where today's is. A slower first read pushes more long sessions past that wait on their first open. *If missed:* turn the matching dial down; then fingerprint a sample of each line instead of all of it, as a recorded relaxation of B-8.
- **U-3. Fidelity cases no fixture covers.** *Move (M1):* run the differential suite under coverage of `backfill.ts` and `chain-follower.ts`; list every branch that produces or withholds an event and that no case reaches; give each a synthetic case or a written reason. By B-1 to B-3 an unreached branch cannot make a wrong page, so the list bounds what is unproven about placement fields and about the resolver's state across dormancy, not about content.
- **U-4. The literal share on real transcripts.** The scene's generator has no context-dependent rows. *Move (M1):* the recorded fixtures' share, counted. A real profile's share can be read later by the parent's real-day instrument from the `releases` entries (names and sizes only), with the owner's consent as for any real-day reading.
- **U-5. Events with no row.** *Move (M4's entry):* count their literal bytes over the scene and the fixtures with workflows. Above a tenth of an index, they get a ticket of their own; this work does not change what they are.
- **U-6. Does the pinned engine ever rewrite below a reader's cursor under the same inode without shrinking the file?** *Move (M1):* a probe under `spikes/protocol-probe/` that records the transcript's inode and size around a rewind, a removed record and a compaction on the pinned binary. *Decides:* whether B-8's fingerprint is a guard against a case that happens or one that is only possible, which U-2's relaxation needs to know; and whether a row rewritten under its own uuid (B-9) is real enough to need delivering again, which would be a change to what a reload sends and so a decision of its own.
- **U-7. The wake after much was appended.** A wake's cost is proportional to the bytes appended while dormant (IX-7). The scene appends little. *Move (M3):* the diagnostic's `bytesRead` at each wake, and a unit test of the proportion. If a real reading shows wakes over the line for this reason, a slow catch-up while dormant is the next step, on a ticket.

## Acceptance & Verification

Items 1 to 6 are Stage 1's; 7 to 9 are Stage 2's; 10 is each landing's.

1. **The switch back is under 1 s.** On the measured lane, `e2e:load-diag`'s `followRelease.json` reads `switchBack.byKind.ordinary.clickToLiveMs.median` under 1000 for the 300 MiB session, over three valid ordinary cycles, each printed. Each of the three is `how: 'hit'` or `'caught-up'`.
2. **A released follow is not read whole.** Unit tests with a counting reader, on an unchanged file: release, then show. The wake makes one stat and reads no bytes; the seam is answered. The next older page then reads only within the span of its own rows. With k bytes appended while dormant, the wake reads exactly those k bytes. In every case no read begins below the lowest row the answer names.
3. **Every answer is unchanged.** The differential suite of Design §9 passes: for every case, each answer's JSON text from the index equals the oracle's.
4. **A file that broke the assumption is rebuilt, never mixed.** Unit tests: replacement, shrink, a rewrite under the same inode, a short read. Each ends in a reload named with its cause; no page holds a value from a row that failed B-8; the lost set is exactly the occurrences whose rows are gone or changed; pages equal the oracle's less that set.
5. **The budget holds and says what it did.** Unit tests: with dormant indexes over `INDEX_BUDGET_BYTES`, the least recently used is dropped, counted and logged, and its next show is a rebuild caused by eviction; a follow that is not dormant is never dropped; over the budget with nothing dormant, nothing is dropped and the excess is counted. The measured run reports the kept index's bytes after each release.
6. **The first read is not made slow.** U-2's bench meets its bar, or the relaxation it names is recorded.
7. **No follow holds a log.** A test asserts no production module imports the oracle. Unit: two transcripts with the same rows and events, one with ten times the payload, give indexes whose bytes differ only by their literals. Measured: in `followRelease`'s owners reading with the 300 MiB session shown, the follow, its index and its cache entries together retain no more than the kept index's bytes plus `PAGE_CACHE_BYTES`.
8. **The same events reach the same receivers.** In shadow, every `session.eventBatch` and `fs.followState` an index-backed follow sends equals the oracle's, in order and in batch bounds, across the differential cases. The attention service's, the owner channel's and DL-62's suites pass untouched (`src/services/attention/`, `src/services/owner/`, `src/services/no-follow-attention.test.ts`, `test/services/unshown-follow-attention.test.ts`).
9. **A reader is never left waiting by a reload.** The test the Pitfalls name: a newest-window read taken during a reload longer than the wait reaches a complete page with no further event from the transcript.
10. **The gates.** Class 1a green on the landing head; every Electron group green on its lane.

**Verification call.** The spec: one independent review by `doperpowers:adversarial-reviewer`, of the architecture and then of the execution section's buildability (IX-1). Each stage's branch: `doperpowers:review-code` at the xhigh rung, its panel, before the landing. Findings are weighed as the parent weighs them: what the change introduced and a person would meet is fixed; what was there before is logged once in `docs/tech-debt-tracker.md`.

**What these checks cost.** Item 1 is one `e2e:load-diag` run per reading on the measured lane, which is long. Item 3 is unit time. Item 6 is one `unit:darwin` job, and a line of the same `e2e:load-diag` run. A looser item 3 (pages only, not every answer) would miss the placement fields, which are the part B-1 to B-3 do not cover.

## Execution

### Constraints on every milestone

- **Measured numbers come from the measured lane, through the existing queue** (`scripts/ci-gate.sh`). No executor runs the scene, Electron, an e2e group or a timing on a machine a person is working on, and none starts, signals or kills a MAWS process there. A focused vitest file is fine anywhere.
- **Additive first.** The index is built beside the log, then a path switches, then the log goes. No milestone leaves a follow that can answer neither way.
- **The oracle is not edited to match the index.** A difference is the index's defect, or a recorded decision (B-9's lost set is the only one).
- **B-1 to B-17 bind.** A rule found wrong is brought to the spec's author before any divergence, not worked around.
- **Nothing private in the repository.** Probe files, heap snapshots and real transcripts are never committed; fixtures are synthetic or already recorded.

### Sequencing

M1, M2 and M3 are Stage 1, on `ux-wave/switch-back`, one landing. M4 and M5 are Stage 2, on a branch cut from master after Stage 1 has landed and its measured reading is in this spec, one landing. Stage 2 does not start before that. Inside a stage the milestones run in order; M1's readings are needed before M2's limits are final, and they come through the queue, so M2's build can begin on the planning values while they are awaited.

### Plan of Work

#### M1: the index, beside the log, proven and measured

**Goal.** Every quiet follow builds the index at its first read and keeps it current. No answer is served from it. The shadow check and the differential suite compare everything.

**Observable result.** Acceptance 3 green with the index in shadow. Written into this spec: U-1's counted figures and the owners' reading, U-2's bench result, U-3's list closed, U-4's share, U-6's probe finding; `INDEX_BUDGET_BYTES` and `PAGE_CACHE_BYTES` set; the packing rule's outcome as a Decision Log entry.

**Exposes.** The index's interface for M2 (place, materialise, account); the diagnostics' `kept` report; the shadow switch.

**Does not touch.** Which follow answers what: every answer is still the log's.

#### M2: release keeps the index

**Goal.** Design §6's dormant state and wake, §5's page read and cache, §7's reload, §8's budget, §10's diagnostics.

**Observable result.** Acceptance 2, 4 and 5 green; 3 still green with released follows answering from the index; `load-release.ts` and `load-diag.ts` changed in the same commit range as the release (K-13).

**Does not touch.** Event-delivering follows; a quiet follow before its first release.

#### M3: Stage 1 on the measured lane, and its landing

**Goal.** Acceptance 1 and 6 read on the measured lane, with 5's report. U-7's reading. The xhigh review. The landing.

**Observable result.** The readings in Progress, with the run's commit. A reading over the line is not a landing: it returns to the design with its `reads` and `wakes` entries.

#### M4: no follow holds a log

**Goal.** Event-delivering follows, agent follows, shown quiet follows and tail-first follows are index-backed. What they send is unchanged (B-13). The oracle moves to test support. Row packing, if M1's rule called for it.

**Observable result.** Acceptance 7 (its tests), 8 and 9 green; U-5 answered.

**Does not touch.** Who is released and when (Design §11).

#### M5: Stage 2 on the measured lane, and its landing

**Goal.** Acceptance 7's measured half; acceptance 1 and 6 read again, since both paths changed; the xhigh review; the landing; Outcomes written.

### Concrete Steps

    # one file while iterating
    pnpm vitest run src/engine-host/fs/<file>.test.ts

    # class 1a, on the pool
    scripts/ci-gate.sh <worktree> --gates static,unit,probes

    # U-2's bench (a ratio, in one job)
    scripts/ci-gate.sh <worktree> --gates unit:darwin

    # acceptance 1, 5 and 7: the diagnostics, on the measured lane
    scripts/ci-gate.sh <worktree> --gates e2e:load-diag
    # then read followRelease.json in the run's report:
    #   switchBack.byKind.ordinary.clickToLiveMs.median   under 1000
    #   switchBack.perSwitch[].how                        hit or caught-up on ordinary cycles
    #   switchBack.perSwitch[].bytesRead
    #   releases[].kept
    #   owners.before, owners.after
    # and in the probe's lines, the session's first backfills entry (U-2's absolute time)

    # each landing
    scripts/ci-gate.sh <worktree> --gates all

### Interfaces and Dependencies

- **`FileReader`** (`chain-follower.ts`) stays the one read interface (B-7). `FsServiceOptions.openReader` is how tests count.
- **`HistoryRequest` and `HistoryPage`** (`follow.ts`) keep their fields. `Follow.snapshot` becomes asynchronous; its callers already return promises (K-11).
- **Probe entries** as Design §10 names them: `wakes`, `evictions`, the new fields of `reads` and `releases`, the `fs.index.*` counters. `load-release.ts`'s `ReleaseLine` is their type on the reading side.
- **Test switches:** `MAWS_E2E_FOLLOW_SHADOW` (B-15), beside `MAWS_E2E_FOLLOW_RELEASE_MS`.
- **Constants** in `src/engine-host/fs/service.ts`, beside `FOLLOW_RELEASE_MS`: `INDEX_BUDGET_BYTES`, `PAGE_CACHE_BYTES`.
- **Class names:** the index and the cache are classes under names of their own, listed in `FOLLOW_CLASSES`, so a heap snapshot's owners count them apart from `Follow` and `QuietFollow`.
- **Depends on:** the parent's `shown` half of `host.interest` (landed), `e2e:load-diag`'s `followRelease` step and its shortened grace, `scripts/heap-owners.mjs`.

## Decision Log

| Id | Decision | Strongest alternative, and why it lost | Who, when |
|---|---|---|---|
| IX-1 | Verification. This spec gets one independent review: the architecture first, then the buildability of the execution section. It is by `doperpowers:adversarial-reviewer`, or, while that agent's model cannot run here (2026-12-12), by fresh-context reviewers of another model. Each stage's branch gets `doperpowers:review-code` at the xhigh rung before it lands. No build starts before the spec review is folded in. | A review of each milestone at medium only. The index replaces the source of every history page, and a wrong page is silent; the panel's separate lenses are what a silent defect needs. | the ticket's Next line; this spec, 2026-12-12 |
| IX-2 | A follow keeps an index of its event occurrences in place of the whole parsed log; pages are read from their byte ranges on demand, with a small cache. Stage 1: quiet follows, where release keeps the index and the switch back and the seam are answered from it. Stage 2: shown follows and event-delivering follows on the same index, with no change to who receives events. Keeping the index across restarts is deferred. | **A, keep the index on release and today's structure otherwise.** The lowest risk; but a shown follow would still hold its whole log, so only the switch is fixed and memory is not. **B, a stored index** in a store MAWS owns (never beside the transcript: C4). It helps a restart, but adds versioning, validation, privacy and cleanup; it is a storage tier for this index, not a rival to it, and may follow. | the owner, on the ticket, 2026-12-12 |
| IX-3 | The equality target is today's `Follow` kept alive since the same first read, compared as JSON text, for every answer. | A fresh fold of the file as it stands (what a release shows today). By K-5 a fresh fold is not a function of the file: sidecar metas, holders and ownership answer differently later. Preserving the first fold is both stricter and what a shown session already has. | this spec, 2026-12-12 |
| IX-4 | An occurrence is rebuilt from a recorded form and its row's bytes, under B-1 to B-4: values proven equal at encode time are left to the line, everything else is kept. | **Replay.** Keep per-row ranges and checkpoints of the mapping context, and run the mapping again from the nearest checkpoint. The smallest index. But its equality rests on capturing every input of a mapping with two dozen context fields and three outside lookups, and on keeping that capture right through every later edit to `backfill.ts`; one missed input is a wrong page nobody sees. The form's equality is a property of an encoder and a decoder alone. **Events kept as objects with only long text removed.** Simple and exact, but an object per event is most of the log's cost on a dense transcript. | this spec, 2026-12-12 |
| IX-5 | In Stage 1 a quiet follow answers from the index only after its first release; before that the log answers and the index rides in shadow. | Quiet follows index-backed from their first read. It would start the memory saving a stage early, but the ruling keeps shown follows for Stage 2, and it would put every quiet read on the new path at once. | this spec's reading of the ruling, 2026-12-12 |
| IX-6 | An index lives while its session is in interest. Only quiet follows go dormant. | Keep the index of a session whose tab was closed, for a faster reopen. Its cost has no bound the person controls; open tabs do. A cold open already answers from the file's end. | this spec, 2026-12-12 |
| IX-7 | A dormant follow is not poked; a wake reads what was appended. | A slow catch-up while dormant, so a wake is always instant. It spends parse time on sessions nobody shows, which the parent's M12 exists to stop. U-7 watches for the case that would bring it back. | this spec, 2026-12-12 |
| IX-8 | A reload keeps the occurrence table whole and points each earlier occurrence at its row in the fresh read; occurrences whose rows are gone or changed are lost, left out of pages and counted. F-2 ruled the lost set acceptable (IX-12). | A new index from the fresh read, dropping the old. Simpler, but the events a reload sends are computed against what was delivered before (K-7), so pages from a fresh fold would disagree with events the reader already holds (the same record under two ids). Keeping lost payloads is not possible without holding them, which is what this work removes. | this spec, 2026-12-12 |
| IX-9 | Each row carries a fingerprint over its whole line, checked on every re-read (B-8). | Today's check alone (the line parses and carries the uuid). It misses a row rewritten in place under the same uuid, and a form applied to different bytes yields a wrong or malformed event. U-2 may relax the fingerprint to a sample, with U-6's finding. | this spec, 2026-12-12 |
| IX-10 | No wire, schema or renderer change; not-ready answers reuse today's three shapes (B-12). | A new "index" page shape or a cursor carrying offsets. Nothing needs one, and every reader would have to learn it. | this spec, 2026-12-12 |
| IX-11 | F-1. `INDEX_BUDGET_BYTES` and the packing rule keep their planning values until M1. M1's counted figures (U-1, U-4) then go to the spec's author, who sets both, writes them here, and tells the owner what the trade comes to in MiB before M2 fixes them. Stage 1's landing also meets the parent's acceptance 8: its A/B/A shows no confirmed regression on a primary metric, P-mem included. If the dormant index makes the engine host's P-mem a confirmed regression, packing the rows moves from M4 into Stage 1. | Set the budget now from the planning figures. They span almost three times (25 to 70 MiB for one session), and a budget too low brings back the loading state the work removes. A budget too high spends the memory M12 returned. A counted figure costs one milestone of waiting, and M2's build can start on the planning values. | the spec's author (ux-wave), 2026-12-12 |
| IX-12 | F-2. B-9 stands. Occurrences whose rows the engine removed or rewrote are lost at a reload. They are left out of pages and counted. Their positions and every other event's id and order are unchanged. This is not read as a change to X1, and no charter entry is made. | Keep the payload of rows already delivered, so pages keep them until the follow is made again, as an unreleased log does today. That is the payload this work exists to stop holding. Today, too, a release followed by a switch back (every two minutes unshown, parent M12) reads the file again and shows only the history it now holds. So a person already sees the lost set's behaviour after every release, and the index makes it no more frequent than a reload. U-6 says whether the pinned engine ever does this. | the spec's author (ux-wave), 2026-12-12 |

## Surprises & Discoveries

What the code at the pin showed that the research map did not, or showed otherwise. The design follows the code.

- **S-1. A rewrite does not rebuild the log.** The map proposed to invalidate and rebuild on shrink, rename or changed content. `ChainFollower.reload` keeps everything delivered and adds a retraction and the new records (K-7), and what it sends is computed against that. Hence B-9 and IX-8.
- **S-2. "Today's fold" is not a function of the file** (K-5). The mapping and the resolver ask the subagent lookup, the holder registry and record ownership. Hence IX-3.
- **S-3. The row table is the large term.** The map's 64 B per row is a packed row. The resolver's `Skeleton` is an object of two dozen fields per row, with a map and two sets beside it (Design §8). Hence the packing rule.
- **S-4. More than the seam scans the whole log.** `cronHistoryOf` and `agentSlice` scan it on every call, and `soughtIn` from its start (K-1). Hence B-5.
- **S-5. Byte ranges exist for rows only.** Anchors, branch notices, unknown lines, the supplied exit and workflow progress have none (K-4). Hence B-3's whole-event case and U-5.
- **S-6. `Follow.snapshot` is synchronous** (K-11), and a page read is not.
- **S-7. The diagnostic would hang.** `followRelease` requires a read-through after every switch back (K-13).
- **S-8. A second array retains every event for no production reader** (K-2).
- **S-9. Offsets are already in some ids.** The map said offsets must never be exposed. `line:<offset>`, `anchor:<offset>` and a reload's `rewrite:<inode>:<offset>` are event ids today. They stay as they are; B-12 adds none.
- **S-10. Readers the map did not list.** Agent follows (`fs.agentEvents`, held by clients) are event-delivering follows and are Stage 2's. The holder callback reaches follows through the service's map (K-10). The map's citation for `Follow.deliver` points at the successor code; the caller is the service's workflow sync.

## Outcomes & Retrospective

Pending.
