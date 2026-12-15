# Transcript index: a long session's history without its whole log (2026-12-12)

> **Ticket:** MAWS #1045, "switching back to a released session without rebuilding its history", taken out of board ticket #951 (performance under load). The owner's ruling of 2026-12-12 on the ticket is the approved design: a follow keeps an index of its event occurrences instead of the whole parsed log, in two stages (IX-2).
>
> **Root:** `docs/charter.md`, child C4 (filesystem state, index and replay). **Parent:** `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`. Its Design §9 sets the line this work answers (a switch back over 1 s for the scene's longest transcript), its DL-52 is the release this work changes, and its DL-62 is why a follow is no longer the only carrier of attention. **Parent pin:** the charter's blob `1c136539dc4fdce6053a3e24940412b9fd0cbe3a`, read at master `c4ceb2b467c8be253044bd6d64fea84a72fcc746`. Every statement below about what the code does was read at that commit and names its file and symbol.
>
> **Contracts that bind here:** D-1 (the engine is driven, never patched). D-12 and C4: the engine's on-disk sessions are the store and MAWS only reads them, so nothing is written beside a transcript; this work writes nothing anywhere. X1: every event, its id and its order stay as they are. X2: the IPC is unchanged and validated on both sides as before. C6's hydration (subscribe and buffer, apply the snapshot, drain by event id) is unchanged.
>
> **Branch:** `ux-wave/switch-back` for Stage 1, landed as `19d7580e6` (#1170). Stage 2 on `ux-wave/index-stage2`, cut from that master (Sequencing).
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

- **Stage 1, the history of sessions MAWS runs** (its history follows). Once its first read ends, such a follow holds the index and no log, shown or not. A released one keeps its index, and the switch back and the page above the live stream are answered from it. The person sees no loading state on the switch back, and scrolling up reads only what the next page needs.
- **Stage 2, every other follow.** A follow that sends events (a session written elsewhere, an agent's transcript) and the short-lived follow of a tail-first read hold an index and no log. Who receives events, and which events, does not change.

Memory moves both ways in Stage 1. A shown session MAWS runs sheds its log, which is the larger amount. A released one keeps its index where today it keeps nothing; that is the price of the switch back, and a budget bounds it. Keeping the index across restarts (a storage tier) is deferred and is not part of this work.

**To see it working.** Stage 1: open a long session MAWS runs, show another tab for more than two minutes, switch back. The transcript is there as on any tab switch, and scrolling up loads the next page at once. `e2e:load-diag`'s `followRelease` step says each switch back was an index hit and how many bytes it read, and its heap owners list no `QuietFollow` holding a transcript. Stage 2: the same holds for `Follow`.

## Progress

- [x] (2026-12-12) The owner's ruling on the ticket: the index, staged (IX-2).
- [x] (2026-12-12) The read path read at the pin against the research map; what differed is S-1 to S-10.
- [x] (2026-12-12) F-1 and F-2 ruled by the spec's author (IX-11, IX-12). F-1's values are set at the hold point after M1c.
- [x] (2026-12-13) Spec review folded in: two independent reviews of `5c92b7686`, one of the architecture and one of the execution section's buildability, each finding ruled by the spec's author (IX-5, IX-13 to IX-16; S-11 to S-14).
- [x] (2026-12-13) The confirming review of `4191316c8` folded in: seven findings, the last spec round (IX-17; S-15).
- [x] (2026-12-12, `84f21fe0c..f76065df6`, reviewed clean) M1a: the encoder and decoder, the fingerprinted rows, the occurrence table and its report. U-1 and U-4 answered; U-6's probe written; its paid run approved by the owner (2026-12-13), waiting on devcloud's secret store (the owner chose to wait for its token; the approval stands). It blocks nothing: B-8's full check stays and no relaxation rests on it.
- [x] (2026-12-12, `c6525d695..863d60993`, reviewed clean) M1b: placement, materialising, reloads and the shadow check. The suite's first share green; U-3 closed.
- [x] (2026-12-13, `a5850c9d4..d46331e5a`, reviewed clean) M1c: the bench, the diagnostic's rows. Its measured run did not complete (the self-hosted lane's link, not the job); the hold ruled on the bench's counted figures instead (IX-22), and the measured reading moves to M3.
- [x] (2026-12-13) Hold: the limits set by the spec's author on counted figures (IX-19 to IX-22); the owner told the trade in MiB (IX-11).
- [x] (2026-12-13, `d46331e5a..94c100666` with master merged at `3b3e6a4e0`, reviewed clean) M2: a history follow answers from the index and holds no log; release keeps the index.
- [x] (2026-12-13, `24aeded1c..00551a6d2`, reviewed clean) M2b: the rows packed (IX-19), and IX-24's eviction cycle, first run on the hosted lane in `e2e:load-counts`' shadow launch (rebuild caused by eviction, shadowDiff 0, the real session's dormant index 29.9 MiB).
- [x] (2026-12-14, landed as `19d7580e6` via #1170) M3: Stage 1 on the measured lane; its comparison; its review; its landing.
  - [x] (2026-12-14) Step 1, the head's `e2e:load-diag` at `b52f9bb6e` (measured lane, green, 54.8 min). Acceptance 1: ordinary switch backs 42.6, 39.2 and 40.9 ms clickToLive (median 40.9; the two cycles before them 42.7 and 39.0), every one a hit with 0 bytes read. Acceptance 5's report: the 300 MiB session's index kept whole and dormant across six releases at 29.64 MiB (rows 14.40, occurrences 12.79, literal 2.07, resolver 0.37), under IX-22's 50 MiB. Acceptance 7's Stage 1 half: the `QuietFollow` row 29.8 MiB against S 29.70 (within 1.2 × S; B-16 holds), `PageCache` 1.9 MiB against its 64 MiB cap, `Follow` under 1.2 MiB. The head's cold read (IX-24, cycle 6 after an eviction and 10 s of quiet): read-through 1993 ms, clickToLive 2001.7 ms, 300.01 MiB read; the step's own read-through 1993 ms, the launch's first 2033 ms (contended). U-7: every wake in the scene was a hit, nothing appended while dormant; the proportion is the unit test of acceptance 2. The one newest-window read outside the seam came while the first read ran and was answered from the log (30.7 ms), so IX-25's bench figure stands for the index's. S-18 records the run's one disturbance.
  - [x] (2026-12-14) U-2 (IX-23, IX-24): U-2 met (2026-12-14, the spec's author): master's `e2e:load-diag` at `e77aa8e87` ran right after the head's in the same span, the self-hosted Mac kept quiet; its switch backs are whole cold reads (its release drops everything), ordinary read-throughs 1810, 1821 and 1864 ms (median 1821; the two cycles before them 1386 and 1685), clickToLive 1830.7, 1840.6 and 1884.4 (median 1840.6). The head's cold read, 1993 ms, is **1.094 times** master's ordinary median, under the 1.25 bar; on clickToLive 2001.7 against 1840.6, also 1.09. The head side is one sample (cycle 6) against master's three, but the margin to the bar (about 14%) is several times master's spread between ordinary cycles (about 3%). The bench's 1.2 to 1.6 were the noisy lane, as IX-23 said. Master's `QuietFollow` row at `owners.before` was 292.4 MiB, the head's 29.8. At the landing head `abcfd73ae` (step 4) the cold read was 2055 ms, **1.13 times** master's 1821, still under the bar.
  - [x] (2026-12-14) Step 2, the A/B/A at `b52f9bb6e` (measured lane, `e2e:load-ab`, green, 83.3 min): base `e77aa8e87` as A1 and A2, the head as B, the 10x5 variant, profile 1 harness. All 57 compared rows read "same" and none is flagged, so acceptance 12 is met. In A1 / B / A2 order: engine-host P-mem cool 162 / 211 / 179 MiB (tolerance and spread 293); engine-host P-idle idle 0.14 / 0.16 / 0.23 s/min; MAWS P-idle idle 4.41 / 4.60 / 4.73; P-switch stream 33 / 37 / 34 ms; P-jank stream.burst 18 / 18 / 18. The head holds about 32 to 49 MiB more in cool. That is the dormant index kept by design (29.64 MiB for the scene's session, IX-22) plus its cache, the trade the owner was told; the comparison's cool tolerance (DL-66) is too blunt to resolve it either way. The run predates both fix waves of the second panel and the confirming review's fixes. It stands for the landing head (the spec's author, 2026-12-14): those fixes remove idle and cost work or close races, with two cost changes weighed. The per-answer parse reuse kept every parsed row until an answer ended, and the review's fix removes that retention. The gap-byte cap (#11) can split one long cold read into several shorter ones. The landing head's `e2e:load-diag` is the check: if its `coldRead` read-through comes out more than 10% over 1993 ms, or its kept index (`releases[].kept`) or Q more than 10% over 29.64 or 29.8 MiB, the A/B/A is run again at the landing head before the PR; otherwise this one stands. S-19 records a near miss.
  - [x] (2026-12-14) Step 3, the xhigh review; the landing is the spec's author's PR, from the head named in step 4. Acceptance 10's hosted set at `b52f9bb6e` (run 49236738760): 54 jobs green, `packaged 4/4` red on `e2e/ux2-shell.spec.ts:587` (the tracker's known resizer signature, "U8b (A5)", recorded since 2026-11-22; this branch touches nothing under `src/renderer`), `e2e/library.spec.ts:636` a flaky pass. The three self-hosted groups passed at `b52f9bb6e` (run 49263572561: `e2e:default` beside the whole class-1 set, `e2e:connectors-oauth`, `e2e:discover`, tested tree the head's own). With class 1a (49235374847) and desk-web (49235374345), acceptance 10 is met but for the `*-live` groups, out by its recorded deviation.
    - 2026-12-14, the first panel (Claude-only, xhigh) on `e77aa8e87..b52f9bb6e`: seven fixes, `1fcb21326..88229ae3c`, confirmed by one review.
    - 2026-12-14, the second panel (cross-model, xhigh, `wf_16ccc443-6f6`) on `e77aa8e87..88229ae3c`: 22 confirmed Important, triaged by the spec's author. Fixed: the correctness and race findings (an all-lost complete page, `sleep()` against the follower's queue, the agent listing before a folding wake, `noteInterest`'s superseded predicate, materialise against a swapped epoch or a stopped follow, `reemit` unverified, the launch journal on a waited seam path, terminal sync outcomes and readiness), the cost findings (awake reports rebuilt every pass, row parses repeated in one answer, every request waiting on priming, unbounded gap reads, the same-length string bucket), and the accounting, diagnostic and privacy findings (two-byte strings' price, every resolver read counted, the dormant report after compaction, fixed log categories, each targeted read's shadow outcome). Recorded in the tracker: the cache charge as a size rather than a heap bound (§5 and acceptance 7 corrected), row columns' empty slots after a large rewrite, a seek reporting a lost message as a match. Fixes `0d9d8c580..c88155a4c` (wave A to `177d4339c`, wave B after it), each with a test that failed before it; the spec's amendments are dated 2026-12-14 in §6, B-9 and §10. Index and shadow log lines name fixed categories only (B-17): pages, seams and error classes by fixed labels (error classes through an allowlist with a constant fallback), a shadow difference as its event index and the two kinds, never an id, a cursor or exception text.
    - 2026-12-14, the confirming review (astra, high) on `88229ae3c..a514946c3`: "incorrect", with open variants of #1, #2, #3, #7, #9, #10, #16 and #17 and a retention regression from #8's parse reuse; the other ten closed. Fixed as wave C, `dec75839c..179299178`, each with a test that failed before it: the lost-window walk steps back by position and always ends (duplicate ids looped it); an interrupted pass's reload stays owed until one reconciles; each of a wake's syncs prepares the listing against its own stat and the last one's outcome is the wake's; a page check failing while dormant is owed to the wake; a waited seam keeps both journal samples; only a newest window at the prime's own cut, epoch and budget waits on it; a row's parse is let go once its siblings are decoded; the remaining verbatim ids and error names left the log lines. By the spec's author's stopping rule there is no third full review: one medium review reads wave C's diff alone, a regression wave C introduces is fixed, and anything else goes to the tracker.
    - 2026-12-14, wave C's review (astra, medium) on `a0589f27e..5587e5691`: two regressions wave C introduced, fixed with tests that failed before them (`f20b2e0aa`: a row's run of siblings is walked once a step, where many requested events of one row made the decode quadratic; `b2f0ff0ae`: a wake owing a page's failed check makes its own first sync the forced reload, where it had folded an append against a prefix known to be changed). Three further variants of R3/R4, R9 and R7 are recorded in the tracker. No further review, by the stopping rule.
  - [x] (2026-12-14) Step 4, the landing head's `e2e:load-diag` at `abcfd73ae` (measured lane, run m3-diag-landing, green, 54.9 min, the lane free of other work). Acceptance 1: ordinary switch backs 43.7, 40.5 and 46.0 ms clickToLive (median 43.7; the two cycles before them 44.1 and 40.5), every one a hit with 0 bytes read; `stepReady` a hit in 1 ms. Acceptance 5: the 300 MiB session's index kept whole and dormant across six releases at 29.64 MiB. Acceptance 7's Stage 1 half: `QuietFollow` 29.8 MiB against S 29.70, `PageCache` 1.9 MiB, `Follow` under 1.2 MiB. The cold read (cycle 6, after an eviction and 10 s of quiet): read-through 2055 ms, clickToLive 2035.1 ms, 300.01 MiB read; U-2 at 1.13. The one newest-window read outside the seam, during the first read, 31.8 ms from the log. R10's conditions (step 2) hold: cold read +3.1% over 1993 ms, kept index and Q +0%, so the A/B/A at `b52f9bb6e` stands. Gates at `abcfd73ae` (tested tree `f684d1ad`): class 1a 49346041758, desk-web 49346049264 and unit:darwin 49346041423 green; hosted `e2e:load-counts` 49346040948 red only on the tracker's known `status.out.unchanged` idle row. Ready to land.
- [x] (2026-12-15) M4's entry decision: how a reader waiting through a reload is brought back (acceptance 9). Acceptance 9's test written first and failing (`36db62b13`: today the log answers through a reload with `complete: false`); the routes read in the code; U-5 read; the author ruled IX-27 (route 1 with a bounded wait and a remote poll), IX-28 (U-5, no ticket) and IX-29 (M4a, one owner of the follower's syncs, before M4).
- [x] (2026-12-15, `30cbeefab..e5928a8d8`, reviewed clean) M4a: one owner of the follower's syncs and their outcome (IX-29). The two tracker rows closed, each by a test that failed before it. Class 1a and desk-web green at `e5928a8d8` (run 49440922020, tested tree its own).
- [x] (2026-12-15, `ee7a16dcf..7dcefd152` with master merged at `4ac0cbe2d`, reviewed clean) M4: no follow holds a log. Every follow is index-backed; the indexless follow lives in test support (B-14 amended); IX-27's wait and the remote poll; the first window pinned under IX-30's shared 32 MiB budget, charged by `jsonFloor`, with its failed read's retry and two exits (§5); `follow.ts` split into `follow-index.ts` and `follow-shadow.ts`. Three review waves; the last read by the stopping rule, its variants in the tracker. Acceptance 13 on the hosted lane at `4ac0cbe2d` (run 49456753862): shadowChecks 39, shadowDiff 0, the disk session's first read and two older pages `match`; red only on the tracker's known `status.out.unchanged` row.
- [ ] M5: Stage 2 on the measured lane; its comparison; its review; its landing.

## Terms

- **Follow:** one transcript file read and kept current by the engine host (`src/engine-host/fs/follow.ts`, over `ChainFollower` in `chain-follower.ts`). A **quiet follow** sends nothing. An **event-delivering follow** sends `session.eventBatch` and `fs.followState`: a session written elsewhere, or an agent's transcript.
- **History follow:** the quiet follow of a session MAWS's own engine writes, which serves its older pages and the seam (`FsService.quietFollow`, kept under `historyKey`). Stage 1 is about these and only these. A tail-first read's follow is also a `QuietFollow` by class and by flag, but it lives for one read and is Stage 2's.
- **Log:** a follow's array of every event it delivered (`Follow.delivered`).
- **Row:** a transcript line that carries a uuid. The resolver keeps a payload-free skeleton of each, with its byte range (`Skeleton` in `chain-follower.ts`).
- **Occurrence:** one delivered event at its place in the log. A record delivered again (a rewind's continuation, a branch flip, a reload) makes new occurrences under ids that carry its delivery count (`occurrenceId`).
- **Index:** the rows, the occurrences and the lookups over them. No event payload.
- **Form:** what the index keeps of one occurrence's event (Design §3).
- **Placement:** deciding which occurrences an answer holds: a window's start, a cursor's place, the seam, a jump's position.
- **Materialise:** rebuild an occurrence's event from its form and its row's bytes.
- **Dormant:** a released history follow that keeps its index. **Dormant end:** its occurrence count when it went dormant. **Wake:** bringing it back.
- **Epoch:** a count that every reload moves; it says which reading of the file the rows' byte ranges belong to.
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
- **K-7 [C] The log only grows, and a reload keeps it.** `ChainFollower.reload` reads the file into a fresh core, then delivers one retraction and the records not delivered before. Nothing already delivered is removed or changed, so a position, once given, is final.
- **K-8 [C] Release drops everything.** `FsService.releaseUnwanted` calls `drop`, which calls `Follow.stop`; the arrays are cleared and `ChainFollower.stop` replaces the core. A quiet follow is wanted while shown, any other while in interest; the grace is `FOLLOW_RELEASE_MS`. `quietReleased` follows the session again when it is shown.
- **K-9 [C] The seam waits for the whole read.** `FsService.seamOf` takes the history follow and waits `SNAPSHOT_WAIT_MS` for its backfill; unfinished, it answers `SEAM_READING`, which `src/engine-host/ipc.ts` turns into a cursor the pager asks again.
- **K-10 [C] A holder's change is told once, to the follows in the service's map**, as `refold` when the holder went and `poke` otherwise (the `HolderRegistry` callback in `FsService`'s constructor). A poke that finds a live holder arms the next exit (`noteHolders`); a refold supplies it (`supplyExit`). Each reads the registry when it runs, not when the change was told.
- **K-11 [C] `Follow.snapshot` is synchronous.** Its callers in `service.ts` (`snapshotOf`, and the answer `tailOrFull` is given) call it after their waits, and both already return promises.
- **K-12 [C] Every byte is read through `FileReader`.** `FsServiceOptions.openReader` lets a test count the reads. `FsFileReader` holds no descriptor between reads and answers no bytes when the opened file is another inode than the last stat saw.
- **K-13 [C] The diagnostic waits for a read-through after every switch back** (`readThrough` in `e2e/support/load-diag.ts`, 180 s). With an index there is none.
- **K-14 [C] A cold open is not this work's.** A session nothing follows yet answers its newest window from the file's end (`tail-first.ts`) while the first read runs.
- **K-15 [M] The numbers.** The switch back: 1.6 to 1.8 s for the 300 MiB transcript (parent Progress, M12). The follows: 380.2 of 433.4 MiB. A followed transcript holds 0.25 to 1 MB of heap per MB of JSONL (`service.ts`, beside `FOLLOW_RELEASE_MS`).
- **K-16 [C] Placing a window sizes more than the window.** `historyWindowStart` walks back from the cursor and stops at the first turn start past the soft budget, so it sizes the whole turn before the window; a rewind in the window walks further (`pullBackToRewinds`). All of it stays within the hard cap.
- **K-17 [C] The service's own events enter outside the follower's queue.** `Follow.deliver` appends to the log at the call (workflow progress, from `FsService`'s workflow sync).
- **K-18 [C] Some ids do not derive from their source row.** A held ring decided at a later record is delivered under the held record's uuid (`recordToEvents`); a peer's delivery that waited for a turn keeps the ids of the record that brought it (`withWaitingWords`); and `anchor:`, `line:`, `branch:`, `rewrite:`, `refold:` and `session:` ids name no row at all.
- **K-19 [C] The first window goes out before the state that announces it.** At the backfill's end `Follow` sends the newest window as batches, then `fs.followState` `following`.
- **K-20 [C] A moved file is told through the poke.** `FsService.relocate` runs inside the predicate `pokeFollows` is given, so an entry the pokes skip before that predicate never learns its new path.
- **K-21 [C] Today's follow answers through a reload.** `Follow.snapshot` gates on `backfilled`, which stays true while `ChainFollower.reload` reports `reloading`, so pages come from the log with `complete: false`. A follow that is `following` answers `complete: true`.
- **K-22 [C] The probe's lines do not leave the run.** They are written under the scene's scratch root (`e2e/support/load-scene.ts`), which `e2e/load.spec.ts` removes when it ends, and the measured upload takes only JSON, JSONL and the engine host's log under `test-results` (`.github/workflows/gate.yml`). What a reading needs must be in a diagnostic's JSON.

## Design

### 1. What a follow holds

| | Today | After Stage 1 | After Stage 2 |
|---|---|---|---|
| History follow, first read done, shown | log | index | index |
| History follow, released, session still in a tab | nothing | index (dormant) | index (dormant) |
| Event-delivering follow, a session's or an agent's, in interest | log | log | index |
| A tail-first read's follow, for its one read | log | log | index |
| Any follow whose session left interest | nothing | nothing | nothing |
| Any indexed follow under the shadow switch | | log and index | log and index |

Once its first read ends, a history follow answers every request from the index and holds no log (IX-5). The log exists beside an index only under the shadow switch (§9). The risk of switching every history read at once is carried by the order of the work: no answer is served from an index before M1's suite is green and U-3's list is closed.

An index lives exactly as long as its session is in interest. Only a history follow is ever dormant; the release of event-delivering follows is as the parent left it (IX-6).

**B-13. What a follow sends is unchanged.** An index-backed follow sends the events the resolver handed it, before they are encoded: the same events, ids, order, batch bounds (`BATCH_EVENTS`) and states as the oracle, and the first window still before the `following` that announces it (K-19). The attention service, the owner channel and the index's summaries read what they read today.

### 2. The index

Three parts, all in the engine host's memory, none written anywhere:

- **Rows:** the resolver's skeletons, as today, each with one more fact: a fingerprint of its line's bytes (B-8).
- **Occurrences:** one entry per delivered event, in delivery order. Each names its source row, or none (K-4), and holds its form and its placement fields. The table only grows, as the log does (K-7).
- **Lookups:** what today's whole-log scans compute, kept so that no answer needs the payload to be placed: an id's position, a message's first position, and whatever else §4's functions read.

The resolver's own state (chain, emitted set, delivery counts, rewind, the read cursor and partial line, the mapping context) stays with the index, so a dormant follow can read on from where it stopped. It is counted with the index (B-16).

### 3. How a page is rebuilt to equal today's

This is the centre of the design. A page is not a parse of its lines: K-5 and K-6 put decisions into every event that no line holds.

**The target.** Every answer of an index-backed follow is, as JSON text, identical to the answer of today's `Follow` that was made at the same first read, poked and told of holder changes exactly when the index-backed follow reads the file or replays them, and given the outside answers of those moments (IX-3, IX-14). The target is not a second fold of the file: by K-5 a second fold can differ from the first, and today's release-and-read-again already shows the person a second fold. Nor is it a follow that was poked while this one was dormant: a dormant follow is a follow nobody poked for a while, and the oracle it is compared with was not poked either.

**What is recorded when an event is delivered.** Every decision is one of two kinds:

- *Whether, where and under what id an event exists.* The ring that turned out to be a person's message, the notification already seen, the start sent once, the record delivered a second time, the exit supplied, the retraction a reload made. These are recorded by the occurrence table itself: an event that was not delivered has no occurrence, and one that was sits at its position.
- *What an event says.* Recorded in its form.

**The form.** When an event is delivered, with its source line's parsed record still in hand, the encoder walks the event's values and sorts each into one of two places:

- **Left to the line.** The value is recorded as a place in the line's parse (or as a named pure function of values there and of the occurrence's own fields, which is how the id forms that derive from a row are kept).
- **Kept in the form.** The value is stored as it is.

**B-1. Two inputs.** Materialising an occurrence reads its form and the parse of its source row's bytes by the follower's own line parser (`parseLine`: leading NULs, JSON, the record schema). Nothing else: not the mapping, not its context, not the resolver, not a lookup, not a clock.

**B-2. Proof by comparison.** A value is left to the line only if the encoder, at that moment, compared it with what the line's parse holds at that place and found them equal: the same object, or an equal string, number, boolean or null. No rule of the form "an event of this kind takes this field from that path" exists. The encoder knows nothing about event kinds.

**B-3. Kept otherwise.** Anything not proven equal is kept in the form, exactly. So is the whole event of an occurrence with no row. These bytes are counted (`literal` in §8).

**B-4. Identical text.** A materialised event serialises to the same JSON text as the delivered one, key order included, so sizes, transport bounds and the differential checks compare text. The text is the target, with JSON's own rules: a key whose value is `undefined` is absent, `undefined` in an array is `null`, a value with `toJSON` is what that returns, `-0` is `0`, and an own key named `__proto__` is a key, not a prototype. The encoder's tests cover each.

**B-18. Nothing is changed after it is encoded.** Neither a parsed record nor a delivered event is mutated once the event is encoded. B-2's "the same object" is a proof only while this holds. Unit tests and shadow runs deep-freeze both at encode time, so a later write throws where it happens.

What this buys: the encoder and decoder are a pair with one property, *decode(encode(event, record), record) equals event*, that holds or fails without reference to the mapping. A mapping branch no fixture covers cannot produce a wrong page while B-18 holds. It can only produce a larger form, which the literal count shows. The mapping is edited often; an edit that keeps B-18 cannot break the index, and one that breaks it throws in the suite.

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

**B-6. Sizes are today's.** An occurrence's size is `eventBytes` or `eventUtf8Bytes` of its materialised event, measured when a placement first needs it and kept with the occurrence. A lost occurrence (B-9) keeps each size that was measured before it was lost, and counts 0 for one that never was.

**Ids.** Every delivered id resolves to its position, and an id the index does not hold is `UNKNOWN_CURSOR`, as today. Most ids derive from their source row (its uuid, a delivery count, an ordinal) and need no entry of their own. Those of K-18 do not, nor do the service's own (workflow progress): they are kept in a map by id.

| Answer | Placed from | Payload read |
|---|---|---|
| The seam (`seamCursor`) | a message's first position, over the launch's uuids | none |
| A cursor's place; an unknown cursor | the id lookup | none |
| The page before a cursor; the newest window | kinds and sizes, backward from the cursor | the page's rows, and the rows of what the walk sizes beyond it (K-16): the turn before the window and a rewind's target, within the hard cap |
| `seek` (`soughtIn`) | a message's first position | none |
| Cron history (`cronHistoryOf`) | fields | the calls it returns, their results and their turns' starts |
| An agent's slice (`agentSlice`) | fields and sizes | the slice |
| A bounded page (`maxBytes`), `omitted` | UTF-8 sizes | as a page |
| The seam's closing exit (`seamExit`) | the last occurrence's `kind`, `id`, `at` | none |

A size, once measured, is kept, and the turn sized beyond a window is the next page up, so with the cache on its rows are usually read once.

Every shape, cursor, bound and flag of `HistoryPage` is unchanged: the newest window, `before` exclusive, `earlier`, an unknown cursor refused, an empty incomplete page before the read is through, the 2 MiB soft and 16 MiB hard budgets, whole turns, a rewind's target pulled in, `sought`, cron history on the newest window only within 256 KiB, the seam's inclusive cursor and its exit.

### 5. Reading a page

An answer is placed (§4), then its occurrences are materialised: the rows they name are read by range through the follow's `FileReader`, each is checked (B-8) and parsed once, and each event is rebuilt from its form.

**B-7. One way in, nothing out.** Every byte is read through `FileReader`, so a counting reader sees all of it. Nothing is written: not beside the transcript (D-12, C4), not in MAWS's own store.

**The cache.** Materialised events are kept in one byte-capped cache for the whole engine host, least recently used out first. It belongs to the service, not to a follow.

- **What it counts.** Heap bytes, by a bound known without measuring the event: an entry is charged twice its source line's bytes, or twice its form's bytes when it has no row. V8 holds a string with any character beyond Latin-1 at two bytes a unit, so twice the line bounds two-byte text, and for one-byte text the second half is room for the objects around it. *Corrected 2026-12-14 (the branch's second panel):* this bounds a line's size, not the heap its decoded events retain. A line made mostly of small structures (a `tool.use.input` kept decoded) retains several times its bytes: a synthetic parse of 250,000 empty objects retained about 17 MB for 750 KB of JSON. The charge is a planning measure that holds for ordinary transcripts, whose payload is mostly strings; the tracker carries the representation that would make it a bound.
- **What enters.** Once its first read is through, a follow that is not dormant puts the events it delivers into it as they pass; at the first read's end the newest window's events enter. So the newest window is usually there, and a page once read stays there while it is recent. A first read does not put every event it maps: on a long transcript nearly all of them would be pushed out again, at a cost the first read pays (IX-25).
- **What leaves.** A dormant follow's entries go at its release. All of a follow's entries go at its reload (B-9).
- **What is pinned (Stage 2).** The first window of an event-delivering follow stays in the cache until it has been sent, so it is sent without a read and before `following` (B-13). *Amended 2026-12-15 (M4, IX-30):* the pin is held by the follow, outside the cache's cap, during its first read, and the pins share `PIN_BUDGET_BYTES`; a first read refused a pin reads its first window's rows when it is placed, still before `following`. *Amended 2026-12-15 (M4's review wave, the spec's author):* a read of those rows that fails is retried after the follower's queued work (the reload the failed check asks for) with a backoff from 100 ms doubling to 5 s, logged once and counted (`fs.index.window.retry`); nothing is sent ahead of the window, and `following` waits for it. Two exits bound the retry: a failure at an epoch after a reload has reconciled since the first failure (the same window failing on two readings of the file) is an index fault and takes IX-18's path, counted and logged once; and a reload that finds the file absent ends the first read as the oracle ends one whose file is gone. A follow stopped meanwhile sends `stopped` and nothing it held.
- The cache is never the truth: every answer is the same with the cache at zero.

### 6. States, transitions and order

A follow's states, beside today's `backfilling`, `following`, `reloading`, `stopped` and `error`:

| State | Holds | Reads the file on a poke | Answers |
|---|---|---|---|
| reading (the first read) | the index, growing | yes | not ready |
| following | the index | yes | from the index |
| reloading | the index | the reload's own read | not ready |
| dormant (history follows only) | the index; no cache entries | no | what the index as it stood can answer; the rest wake it and wait |
| waking | the index | the wake's reads | the same as dormant |
| stopped | nothing | no | as a stopped follow answers today |

A follow that still holds a log (an event-delivering follow in Stage 1, the oracle under the shadow switch) answers from the log in every state, as today. "Not ready" is one of the three shapes that exist today and nothing new (B-12).

| Event | From → to | What happens |
|---|---|---|
| The first read ends | reading → following | as today |
| Release: a history follow unshown for the grace, its session still in interest | following → dormant | The cache entries go. The index and the resolver's state stay. Nothing is sent. |
| Release with the session out of interest; unbind, rebind, `fs.unfollow`, host stop; interest lost while dormant | any → stopped | as today; the index goes |
| A request, or the session shown again | dormant → waking | Marked waking when the request is taken, before any await. |
| The wake's work, on the queue | waking → following | One poke: a stat, then by its result the appended bytes read through the same resolver, a reload (§7), or nothing. Then each owed holder change, in the order it was told, as the `refold` or `poke` it was. |
| A holder change while dormant | dormant | Appended to the follow's owed list; no read. The list is kept in order and never merged (K-10). |
| A path change while dormant | dormant | Taken at once, as for any follow (K-20); no read. |
| A poke or a page read finds the file replaced, shrunk or changed; a re-fold of a held branch | following → reloading → following | §7 |
| The budget is passed | dormant → stopped | §8; counted and logged. Never a waking follow. |

**The wake's stat.**

| The stat says | What follows |
|---|---|
| Same inode, same size | Nothing is read. |
| Same inode, larger | The appended bytes are read through the same resolver. |
| Another inode, or smaller than the cursor | Reload (§7). |
| No file (it moved and the new path is not known yet, or it is gone) | As a poke that finds no file leaves a follow today: nothing changes and the next poke looks again. Placement still answers. A page whose rows cannot be read is not ready, and the miss is counted. A path change that arrived while dormant was already taken, so a moved file is found at its new path and, the inode being the same, read on. |

**Order.**

- **One writer.** Rows and occurrences change on the follower's serial queue, as the resolver's state does today. Release and the wake's work run on it. One exception stays as it is today (K-17): the service's own events are appended at the call, where the oracle gets them.
- **An answer is cut when its request is taken.** Its end and the occurrence count are fixed then. What is appended after is not in it, as with today's synchronous cut.
- **What a dormant index can answer, it answers at once.** Positions below the dormant end are final (K-7). So a request that finds the follow dormant or waking does not wait for the catch-up when the answer lies below that end: a page before a cursor below it; the seam, when a message of the launch is found below it; `seek`, when its message is found below it. Such an answer is an ordinary one (B-12). Every other request waits for the wake as a request waits for a first read: `SNAPSHOT_WAIT_MS`, then not ready. That is the newest window, a cursor at or past the end, and a seam or a jump whose message is not found below it, since the suffix may hold it.
- **Materialising runs off the queue,** so a page never waits behind a read of rows it does not name. B-8 is what makes this safe while a wake's stat may be finding another file: a row read from the wrong bytes fails its fingerprint.
- **A failed row looks at the epoch first.** Moved since the read began: a reload has swapped the rows under it. The read is done again once against the new rows, and is no cause for a reload. If the epoch moves again during that one retry, the answer is not ready. Unmoved: the assumption failed (§7). *Amended 2026-12-14 (the second panel):* the epoch is checked after every read, a passing one too, since a reload can swap the rows under a read that succeeded; a move places the answer again at the same count against the rows as they now stand (the lost set moves with the epoch), and that is the one retry. A read that ends while a reload runs is not ready. A page is not served if its follow was stopped, or its index let go, while the read ran.
- *Amended 2026-12-15 (M4a, IX-29):* every request that may read the file is told to the follower, and one drain on its queue makes the syncs. Pokes told before one drain are one sync; holder calls are never merged (IX-14). A drain runs up to the first sleep asked, and that sleep stays told until its own drain settles it, so a second release asks for no second sleep. A reload owed for a page's failed check is tied to the reading it failed against (its epoch): any reconciled reload settles it, a re-fold's included, which no longer reloads a second time for nothing; one told after a sleep was asked but before that sleep's drain runs is made by that drain, while the follow is still awake, rather than at the wake. The agent listing is caught up before rows are mapped by every drain after a sleep, until one completes a catch-up. A wake's rejected first stat is made once more.

**B-12. No new shapes, no wire change.** An index-backed follow that cannot answer yet answers in a shape that exists today: a page before a cursor is the empty incomplete page that names the same cursor, a newest window is the empty incomplete page, and the seam is `SEAM_READING`. "Cannot answer yet" is four cases and no more: the first read is not through; a reload is running (§7); the follow is waking, the request needs the suffix, and it has waited out `SNAPSHOT_WAIT_MS`; or the file refused a page's row read (an I/O error, counted as `fs.index.unreadable`; IX-26). An answer given early from a dormant or waking index (Order, above) is none of these: it is a whole answer and carries `complete: true`, which is what the oracle, not yet poked and still `following`, answers (K-21). A cursor the index does not hold is `UNKNOWN_CURSOR`. `session.events`, `session.eventBatch`, `fs.followState` and `host.interest` keep their schemas, and the wire's minor is not raised. No cursor carries a byte offset that it does not carry today (S-9).

**B-10. Dormant means idle.** A dormant follow is not poked by the watcher or the stat timer, does not keep that timer armed, and reads nothing until a wake. Its cost while unshown is its index's memory and nothing else (IX-7).

### 7. When the file is not append-only

**The assumption.** For one inode, the bytes below the follow's read cursor do not change while the file's size stays at or above the cursor. The engine appends; what rewrites a transcript (the resolver's own list: garbage collection, a removed record, hydration, relocation) replaces the file or shortens it. Today's follow rests on the same assumption (K-3). U-6 checks it against the pinned engine.

**B-8. A row is verified before it is used.** Each row records a fingerprint over its whole line when it is first read. A row re-read for a page must have its recorded length, parse, carry its uuid and match its fingerprint. If any of these fails, no value is taken from that read and no page is built from it. With the epoch unmoved (§6), the assumption has failed and the follower syncs: it reloads, or finds no file.

| What happened | Noticed | What follows |
|---|---|---|
| Appended | the next poke, or the wake's stat | The suffix is read through the same resolver. The index grows. |
| Replaced (another inode) | the stat | Reload |
| Shrunk below the cursor | the stat | Reload |
| Rewritten under the same inode, no smaller | not by a stat; by B-8 when a changed row is read | Reload. Until then the placement fields of changed rows are the old content's, as today's log keeps the old content until the follow is made again. |
| A read cut short or answered by another file | the read | The follower's sync: a reload, or no file |
| A held branch folded in (`refold`) | the registry's call, or owed at wake | Reload, as today |

**B-9. A reload keeps the log whole.** As today (K-7), a reload reads the file into a fresh core, sends one retraction and the records not delivered before, and removes nothing. The occurrence table keeps every earlier occurrence at its position under its id. The epoch moves, the follow's cache entries go, and each earlier occurrence is pointed, by its source row's uuid, at that row in the fresh read:

- The fresh row has the same fingerprint: the occurrence materialises exactly as before, from the row's new range.
- The row is gone, or its bytes differ: the occurrence is **lost**. Its content exists nowhere. A row rewritten under its own uuid is in this case too: its earlier events are lost and, as today, the reload does not deliver the row again, so pages lack it until the follow is made again (U-6 says whether the engine ever does this).
- *Added 2026-12-14 (the second panel):* a page before a cursor that would keep none of its events, every one lost, is not answered empty and complete (the pager reads that as the end of history). The answer is the window before it, placed as a page before the skipped window's `earlier`, walking back until a window keeps an event or history ends; the newest window, an agent's slice and first events are not walked. A `seek` whose message stood in a skipped window answers `sought: absent`. The oracle's lost-rule cut walks by the same function.

**What a lost occurrence still is.** It keeps its position, its id and its placement fields, so cursors, counts, turn boundaries and the seam hold, and `earlier` may name it. Its size is B-6's. Every cut runs over all occurrences, lost ones included, with those sizes; the lost ones are then left out of the events an answer returns, and counted.

**Two differences from the oracle, and no others.** Both come from a reload, and neither can be otherwise without holding payload.

- *The lost set* (IX-8, IX-12). What the person sees is what a restart shows today: the history the file now holds.
- *Not ready through a reload* (IX-17). Today a follow keeps answering from its log while it reloads, with `complete: false` (K-21). An index-backed follow cannot: the rows its pages name are being read again and re-pointed. Until the reload ends, a page before a cursor and the seam are B-12's not-ready answers, and the reader asks again, as it does through a first read (the pager once a second, thirty times: `PAGE_RETRY_MS` and `PAGE_RETRIES` in `src/renderer/src/transcript/source/older.ts`). The same request asked once the follow is following again gets the oracle's answer.

A reload is a whole read, and the only one. The diagnostics name it a rebuild, with its cause (§10).

### 8. Memory: the model and the budget

**The model.** What an indexed follow holds is

    R × r  +  E × e  +  literal  +  dictionaries  +  resolver

with R rows at r bytes each, E occurrences at e bytes each without their literals, the literal bytes of B-3, dictionaries (paths, shapes, shared strings, the id map of §4) that grow with a transcript's variety and not its length, and the resolver's other state (the delivery counts, the chain and its sets, the mapping context's maps).

**Planning figures, none measured.** The scene's 300 MiB transcript is dense: no record the follower skips, four rows and six events to a turn of about 6 KB, so roughly 200,000 rows and 300,000 events. A row as the resolver keeps it today is one object of two dozen fields with its strings and its entries in a map, two sets and the delivery counts, nearer 500 B than 300; packed into columns, about 64 B. An occurrence packed is 32 to 48 B. That puts the scene's index near 110 MiB with rows as they are and near 25 MiB with rows packed, against a log of up to 300 MiB (K-15). A real transcript has far fewer rows per megabyte: the record types the follower skips unparsed were two thirds of one real transcript's bytes (`chain-follower.ts`, above `skipped`). **The rows, not the occurrences, are the larger term unless they are packed** (S-3).

**The limits.** M1c proposes counted values (U-1, U-4); at the hold point before M2 the spec's author sets them (IX-11). Until then the code carries the planning values, so nothing is unset:

- `INDEX_BUDGET_BYTES`, planning value 256 MiB: the most that dormant indexes together may hold, by their own reports (B-16; IX-21).
- `PAGE_CACHE_BYTES`, planning value 64 MiB of charged bytes (§5): the cache's cap. It must stay at or above 32 MiB, twice the hard window, so a hard window's events fit under their charge.

**The rule for packing rows,** as a ratio M1c can read. At M1c's head a history follow still holds its log beside its index. In `followRelease`'s second cycle, at `owners.before`: Q is the `QuietFollow` row's retained bytes, and S is the sum of the `indexes` field's reports for the history follows alive at that moment (§10; `followRelease.json` carries them beside the reading). The ratio is S ÷ (Q − S): what the indexes hold against what the logs hold. Above one fifth, packing the row table is part of M4; under it, it is a line in the tech-debt tracker. One fifth is where the scene's follows would hold about 75 MiB in place of 380. The fraction is the author's to set with the reading (IX-11).

**B-11. An index is never dropped silently.**

- The budget is weighed on the dormant indexes' reports summed (IX-21). Only a dormant index is ever dropped for it, least recently used first, until that sum is within the budget. A follow that is reading, following, reloading or waking is never dropped; a request marks its follow waking when it is taken (§6), so no drop can fall between a request and its wake.
- Each drop is counted, and logged with the session's tag and the bytes freed. The follow is stopped as a release stops one today, so the next show reads the transcript again and the diagnostics call that a rebuild caused by eviction.
- When the reports of every live history index, awake ones included, sum past the budget and no dormant index is left to drop, nothing is dropped and `fs.index.overBudget` counts the crossing. It is diagnostic only: a shown session's index is the price of showing it, and it replaces a larger log (IX-21).

**B-16. An index accounts for itself.** It reports its follow's bytes by the model's five terms, exactly for what it holds in buffers and by a stated per-entry figure for what it holds as objects. The budget counts these reports. The check of the report is the heap: from M2 on a history follow holds nothing else, so at M3 the `QuietFollow` row must be within a fifth of S. A report off by more is a defect in the report, and the packing ratio is then read again.

### 9. Proof before any path switches

**B-14. The oracle stays.** Today's whole-log `Follow` is the reference. Through Stage 1 it is also production code (every event-delivering follow). After Stage 2 it lives as test support only: no production module imports it, and a test asserts that. *Amended 2026-12-15 (M4, the spec's author):* the indexless reference follow lives in test support (`oracleFollow`), and a test asserts no production module imports it. No production path builds an indexless follow except two: IX-18's fallback after a second throw, the degraded mode that keeps a deterministic index fault recoverable, logged once and counted (`fs.index.fallback`); and the shadow under `MAWS_E2E` (B-15). The code that keeps a log stays in `Follow` for those two only. Rejected: dropping the fallback, which would leave such a session not ready until it is shown again.

**The shadow check.** A follow in shadow keeps both the log and the index, through dormancy too, and computes every answer both ways and compares their JSON text: pages, the seam, `seek`, cron history, agent slices, first events, the tail window, and in Stage 2 every batch and state it sends. The oracle is driven on the index's schedule (IX-14): poked when the index reads, told of a holder change when the index replays it. With the check on, each occurrence is also decoded at encode time against the line in hand and compared with the delivered event, and records and events are frozen (B-18). §7's two differences are the only ones allowed. After a reload the comparison is with the oracle's log cut under the rule for the lost. An answer that is not ready because a reload is running is counted apart (`fs.index.shadowNotReady`) and not compared; the same request, asked again once the follow is following, is. Any other difference throws in a unit test. In an app launch it is counted and logged by kind and id only (B-17), and the log's answer is served.

**B-15. The shadow switch is a test's.** `MAWS_E2E_FOLLOW_SHADOW=1`, read under `MAWS_E2E=1` only and never a setting, by the rule and the test that `MAWS_E2E_FOLLOW_RELEASE_MS` has (`release-switch.test.ts`). It doubles a follow's memory and adds to its reads, so no measured run sets it.

**The shadow in an app launch.** `e2e:load-counts` carries it: after its counted windows, one more launch of the counted scene with the shadow switch on, the probe on and the release grace shortened as `followRelease`'s launch shortens it. The step shows a long resumed session, scrolls up two pages, shows another tab until the release, switches back and scrolls up again. It asserts that `fs.index.shadowDiff` is 0 and that `fs.index.shadowChecks` is not, so a pass is never an empty one.

- *Why this group.* It is not on `MEASURED_E2E`. Its scene already holds long sessions MAWS runs, with history follows on a real engine host. And it already carries the probe the counters are read from.
- *Why a launch of its own.* So that no counted bound sees the shadow's extra reads.
- *What is new.* The scrolling. No unmeasured group pages history through the engine host today: `e2e:transcript` pages a renderer harness, and `e2e:cross-build`'s seam case pages for real but runs two builds and no probe.
- *Cost.* One more scene launch in a group budgeted 40 minutes (`E2E_MINUTES`); the budget is raised if the launch needs it.

**The differential suite** drives the index and the oracle over the same bytes on the same schedule, and walks every answer at three window budgets. Its cases, by the milestone that first runs them:

*M1b: what needs no dormancy, with the cache at zero.*

- Framing: a UTF-8 character split across two reads; a torn last line completed later; leading NULs; a line over the 8 MiB deferral; an event alone over the hard cap.
- The chain: gaps, sidechains, compaction boundaries, anchored, unanchored and terminal rewinds with their continuations, branch flips, a held branch and its re-fold, records delivered a second and third time.
- The mapping's context: the ring held and decided both ways, waiting words, a waiting peer delivery, held approvals, bridge rows and their mirror lines, a subagent whose meta arrives late, a notification seen twice, a record with no timestamp.
- Outside the file: the supplied exit and its re-arming by a holder that came and went, in both orders.
- The file, while following: replacement, shrink, a rewrite under the same inode with rows removed and with rows changed (the lost set and its sizes are asserted), a read cut short.
- Readers: two clients paging one follow; a page read across a reload, and one asked while it runs (not ready, then compared when asked again).
- Shapes: `before`, `seek` in each of its four standings, the seam with and without a message before it, the seam's last row over the bound, `maxBytes` with `omitted`, cron history with results and turn starts, an agent's slice, a window whose walk sizes the turn before it, ids of every form in K-18 used as cursors.
- Every recorded transcript under `test/fixtures/transcripts/`, whole and appended in seeded random pieces.
- A seeded generator of line sequences and poke schedules, as a property test of the whole walk.

*M2 adds: dormancy and the cache.*

- Appends while dormant, small and large; a page below the dormant end, the seam and a `seek` answered while a large catch-up is still reading; the same three with their answer in the suffix, which wait.
- Holder changes while dormant: one, and several in each order, replayed at wake.
- The file changed while dormant: replaced, shrunk, moved to a new path, gone.
- A request that wakes a dormant follow; a release during a page read; an eviction attempted between a request and its wake.
- A row that fails after the epoch moved (one retry, no reload); the epoch moving twice (not ready, which a running reload allows).
- Every M1b case again with the cache at its cap.

*M4 adds: what only an event-delivering follow has.*

- Every batch and state sent, against the oracle's; the first window before `following`.
- Workflow progress beside the transcript, appended at the call while the follower's queue is busy.
- An agent's own transcript; a tail-first follow from `startAt` and its `tailWindow`.
- A newest-window read during a reload (acceptance 9): held past the wait, brought back by `following` (`index-reload-reader.test.ts`); shorter than the wait, answered complete with no not-ready answer. And in the renderer, the session source reading another machine's session polls while it waits and stops at a complete answer.

*M1a, alone:* a property test of the encoder and decoder (B-1 to B-4, B-18) over arbitrary event and record trees, JSON's rules included.

**Sequence.** M1 builds the index and runs it only in shadow. No answer is served from it until the suite's M1b share is green and U-3's list is closed. M2 then switches history follows.

### 10. Diagnostics

The engine host's probe entries (`lineEntry`, `lineField` and `count` in `src/shared/perf/counters.ts`, written under `probing()`), read by `test/support/load-release.ts` and `e2e/support/load-diag.ts`:

- A line field, `indexes`, on every probe line: each live index as `{ session, role, state, rows, occurrences, lost, bytes }`, with `role` one of `history`, `events`, `agent`, `tail`, and `bytes` by the model's five terms. It is what S is summed from at a heap snapshot's moment.
- A new entry list, `wakes`: `{ session, at, ms, kind, cause, bytesRead }`. `kind` is `hit` (the file had not changed; no bytes read), `caught-up` (only appended bytes read), `rebuild` (a reload), `absent` (no file) or `failed` (the sync did not complete: cause `interrupted` when every attempt was cut short, null for an error; added 2026-12-14, the second panel, since a failed wake reported as a hit made a switch back look ready). `cause` is null, or one of `replaced`, `shrunk`, `changed`, `interrupted`, `refold`, `index-error` (IX-18). *Amended 2026-12-15 (M4a, IX-29):* a wake's kind is decided by its last look at the file, so a wake whose final drain finds no file is `absent` whatever an earlier reload in it did; and a reload owed for a page's failed check is named `changed` whenever it is made, also after a wake whose forced reload found no file (it read `interrupted` there before).
- `reads` entries gain `bytesRead` (the bytes read from the file to answer), `from` (`log`, `index` or `cache`) and `waited` (whether the answer waited for a wake). Under the shadow switch they also carry `shadow`: `match`, `mismatch` or `skip` (added 2026-12-14, the second panel); `shadow.json` gains `afterWakeShadow` and `evicted.shadow`, and the shadow launch requires the first older page after the wake and after the eviction rebuild to be `match`.
- `releases` entries gain `kept`: the index's report, written before a stop and, for a kept index, once dormant (after `sleep()`'s compaction; amended 2026-12-14), with whether the index was kept. A new list, `evictions`: `{ session, at, bytes }`.
- Counters: `fs.index.wake.hit`, `.caughtUp`, `.rebuild`, `.absent`, `.failed`, `fs.index.bytesRead`, `fs.index.evicted`, `fs.index.lost`, `fs.index.unreadable`, `fs.index.overBudget`, `fs.index.shadowChecks`, `fs.index.shadowNotReady`, `fs.index.shadowDiff`, `fs.index.dropped` (IX-18), `fs.index.fallback` (IX-18, amended).

`load-release.ts` learns: `readyAfter(lines, session, since)`, the first wake or read-through of the session's history follow after a moment, as `{ how: 'hit' | 'caught-up' | 'rebuild', cause, ms, bytesRead, pid }`, passing over an `absent` or `failed` wake, which is not ready (a fresh follow's `backfills` entry is a rebuild whose cause is the eviction or release before it); the switch-back summary carries `how` and `bytesRead` per switch; `indexReports(lines, at)`, the `indexes` field nearest a moment; `FOLLOW_CLASSES` gains `TranscriptIndex` and `PageCache`, so the owners' rows name them.

`load-diag.ts`'s `followRelease` learns: it waits for `readyAfter` where it waits for a read-through (K-13: unchanged, it would time out on the first switch back). An ordinary cycle whose switch back is a rebuild is invalid and says why, so a fall back to reading again can never pass as a switch. It writes into `followRelease.json`, since nothing else of the probe leaves the run (K-22): the kept index's report after each release (`releases[].kept`); each switch's bytes read and whether it waited; beside each owners reading, `indexes`, the reports S is summed from (`indexReports` at the snapshot's moment); and `firstReadThrough`, the 300 MiB session's first `backfills` entry.

**B-17. Names and sizes only.** Entries and logs carry names, session tags of the test launch, kinds, ids, times and sizes; never a transcript's text (parent DL-12).

### 11. Scope: what this does not touch

- **No stored index.** Nothing survives the engine host. A storage tier is a later design (IX-2).
- **No change to who is released.** Event-delivering follows are held for the whole interest, as parent DL-52 left them. DL-62 removed two reasons for that; checking the remaining readers of `session.eventBatch` and releasing them is separate work.
- **No change to the mapping or the resolver's decisions.** `backfill.ts` and the chain logic in `chain-follower.ts` keep their behaviour; the index observes what they deliver. Packing the row table changes how rows are held, not what the resolver decides.
- **No change to a cold open.** Tail-first (`tail-first.ts`) and its ladder stay; with no stored index, a first open still reads the file once.
- **No wire or schema change** (B-12). The renderer changes in one place only (IX-27): its session source, reading another machine's session, asks again every `REMOTE_FOLLOW_POLL_MS` while its last answer was empty and incomplete, and stops at the first complete one.
- **Not the live stream's ring or journal** (`session-stream.ts`), **the replay sources, or the search worker** (`search-text.ts`).
- **Not the parent spec.** Its pointer to this one is its author's to add.

### Open forks

Both were ruled on 2026-12-12 (IX-11, IX-12). The forks are kept as they were written, so the rulings can be read against them.

- **F-1. How much memory unshown sessions may hold.** The parent's M12 gave a released session's memory back whole, and the person paid with a loading state. Stage 1 reverses that trade: a released session in a tab keeps its index (by the planning figures, 25 to 70 MiB for the scene's longest; after the review, §8 plans 25 to 110). `INDEX_BUDGET_BYTES` is where the trade turns back: above it the oldest dormant index is dropped and that session's next switch back is a loading state again. The value, and the fraction in the packing rule, weigh memory against how often a person meets that state. *Default:* 256 MiB and one fifth, until M1's readings are in front of whoever rules.
- **F-2. Events whose transcript lines the engine removed or rewrote** (B-9). Today such events stay in older pages until the follow is made again, because the log still holds them. An index cannot hold them, so they leave the pages at the reload. X1 binds every event, id and order; this is the one place a page differs. *Default:* B-9 as written, since the only alternative is to hold payload for rows already delivered, which the ruling of IX-2 excludes. It needs a yes from the spec's author, and a dated entry in the charter if they read it as a change to X1.

### Notes and pitfalls (advisory)

Provisional; the executor revises them on contact with the code.

- **Stage 1's switch goes by role, not by class.** A tail-first read's follow is a `QuietFollow` with the quiet flag set (`FsService.readTail`). What Stage 1 switches is the history follow: the one `quietFollow` makes under `historyKey`.
- **Where encoding happens.** `FollowerCore.emit` has the record and the events together; `ChainFollower.deliver` assigns the final id and drops a second `session.started`. The form must describe the event as delivered, so either encode in `deliver` with the record carried on `Produced`, or encode in `emit` and adjust the id in `deliver`.
- **A reload's fresh run maps every record and delivers few.** Encode what is delivered, not what is mapped: carry the form on `Produced` and drop the rest, or re-read the delivered rows by range.
- **Matching depth is the dial** between first-read time and bytes per occurrence (U-2). Whole subtrees by identity first (a tool's `input`, a content block: the mapping passes most through untouched), then long strings by value, then short leaves. Stopping early costs literal bytes and is still exact.
- **A slice of a place** is one more proof the dial can hold: a value equal to a stretch of a string in the line, recorded as the place with a start and an end, compared at encode time like any other. The mapping makes such values where it trims: a person's message with its shell tags stripped (`bashStripped` and `parseBash`, in `userEvents`), a task notification's result and its capped summary (`taskState`), a blocked prompt (`blockedPrompt`), a peer's text, a hook's stderr (`blockingHook`). Whether it is built is U-4's to say: it is worth its code only if those values are a real share of the literal bytes.
- **Most ids need no map of id strings.** That map for every event would be tens of MiB for the scene. A row can hold the position of each of its deliveries; only K-18's ids go in the map.
- **The first message position per uuid** answers both the seam and `seek`. Most message uuids are row uuids; the rest (a queued prompt's `source_uuid`) need a small map of their own.
- **Sizes stay lazy** to keep the first read at today's cost; measuring every event at encode time is a `JSON.stringify` of the whole transcript. Placing a window then materialises backward in steps until it is placed.
- **Coalesce a page's row ranges into few reads.** `FsFileReader.read` opens, stats and closes on every call, and a real transcript's rows are spread among skipped records.
- **Wake reads no agent listing unless it has a suffix to map.** `quietFollow` brings the listing up to date before a first read. On an unchanged file a wake maps nothing, so that wait would buy nothing and sit on the switch back.
- **The holder callback, the two timers and `pokeFollows` iterate `follows`.** A dormant entry that stays in that map must be skipped by the reads, must append the callback to its owed list, and must still be offered to `pokeFollows`' predicate, which is where `relocate` runs (K-20).
- **For the owners' rows to separate,** the index refers to rows by number, not by object, and the cache holds no reference from a follow. Rows nest: a follow's row includes its index's.
- **`ChainFollower.delivered` and `materialized()`** hold a second reference to every event (K-2). Tests read them; production does not.
- **Stage 2, events with no row keep growing.** Workflow progress is kept whole (K-4), as the log keeps it today; U-5 sizes it.
- **Stage 2, a tail-first follow** lives for one read. `mapTail` reads only `kind`, `toolUseId` and `at` from its log, which are placement fields.

### Empirical unknowns

Each is delegated to the milestone named, with the move that resolves it. Verdicts are written back here.

- **U-1. The index's size.** r, e, the literal share, the dictionaries and the resolver's state, per row and per event. *Move (M1a):* a counted reading of the index's own report over the scene's generator (`test/support/load-transcript.ts`, at a size the pool runs; the per-row figures do not depend on length) and over every recorded fixture. *Then (M1c):* the scene's reading on the measured lane, with the packing ratio of §8. *Decides:* the two limits and the packing rule's outcome, at the hold point. *Verdict, M1a (2026-12-12, `index-figures.test.ts` at `f76065df6`, counted, after IX-18's trim):* over the generator at 8 MiB, r = 528 B a row (the skeleton, its map entry and the index's source table), e = 56 B an event without its literal as read and 44 B after `compact()` (19 B of columns, the form's structure, the tool-use-id arena), literal 8 B an event, the resolver about 55 B a row, dictionaries flat at 11 KB. Projected to the scene's 300 MiB transcript: about 119 MiB, rows 80% of it (S-3 holds), and a packing ratio near 0.33 against the logs' 380 MiB, a forecast M1c measures.
- **U-2. The first read's cost.** Encoding and fingerprinting ride on a cold read. *Move (M1c):* a bench in the pattern of `tail-first-bench.test.ts`: the first read-through of a generated 300 MB transcript with the index on and off, in one job, so its figure is a ratio. It prints the ratio and asserts nothing about it: a timed bound on shared runners is noisy, and a red there would block every landing. The absolute time is the scene's 300 MiB session's first read-through in `e2e:load-diag` on the measured lane, which `followRelease.json` carries as `firstReadThrough`. *Bar, read by the spec's author at M1c:* no more than a quarter slower, and under `SNAPSHOT_WAIT_MS` where today's is. A slower first read pushes more long sessions past that wait on their first open. *If missed:* turn the matching dial down; then fingerprint a sample of each line instead of all of it, as a recorded relaxation of B-8. *Verdict (2026-12-13, unit:darwin, 300 MiB of the scene's generator, index-only arm against today's log with no fingerprint):* M1c's arms at `d46331e5a` and `61899a73c` read 1.44 on/off (medians), nearly all of it encoding, with the fingerprint within the noise (fingerprint/off 0.915). M2 cut the encoder's cost (shapes and places through tries, a place's number kept on its line's node, long strings found by length and comparison) and read the dial (IX-20): at the full dial 1.26 on/off at `55b8cf3e7` (run 49087465888, load 17) and 1.201 at `6ef540509` (median; minimum 1.172; load 12.1), literal 1.8% of the index; keeping strings under 32 or 256 characters literal bought nothing (1.324 and 1.252, literal 5.4% and 7.8%). A third reading at the full dial, at `3b3e6a4e0` (run 49097610521, load 14.4), gave 1.567 on/off (median; minimum 1.371): at these loads the bench moves more between runs than the bar's margin, so whether 1.25 is met is not decidable from it (minimums 1.17 to 1.37). The fingerprint is not sampled and B-8's full check stays. Ruled (IX-23): U-2 is decided at M3 on the measured first read-through, against master's in the same span; the bench stays a regression check without a verdict. *Met at M3 (IX-24's cold read):* 1993 ms against master's 1821, 1.094 times; M3's Progress has the figures.
- **U-3. Fidelity cases no fixture covers.** *Move (M1b):* run the differential suite under coverage of `backfill.ts` and `chain-follower.ts`; list every branch that produces or withholds an event and that no case reaches; give each a synthetic case or a written reason. By B-1 to B-3 and B-18 an unreached branch cannot make a wrong page, so the list bounds what is unproven about placement fields and about the resolver's state across dormancy, not about content. *Verdict, M1b (2026-12-12, at `9c9bda91e`, the suite under its sweep with coverage):* closed. `backfill.ts`: 816 of 818 code lines reached; the two unreached are `coordinatorMessage` (an agent's own follow, Stage 2) and the `progress` case (unreachable: the follower drops progress rows before mapping). Its partial blocks are value-only fallbacks inside an event already delivered, agent-follow arms (Stage 2), legacy teammate detection superseded by the arrivals reader, a record with no uuid (never mapped), held-ring parent fallbacks and attachment companion arms; each makes kinds a reached arm makes. `chain-follower.ts`: 714 of 741 reached; the 27 unreached are accessors no follow path calls (`successor`, `snapshot`, `unrootedAt`, `chainOpensTurn`, `offsetOf`, `materialized`), and its partial blocks are stat-and-read races, a stop during a sync, defensive fallbacks, a local command's silent re-emit, a rejoin and held-turn timestamps, all asserted by the follower's own suites and all passing through the one recorder the shadow compares. The index's own unreached lines are M2's `compact`, report-only accessors, the 4 GiB arena guards and codec paths no follower event carries, covered by the codec's property test.
- **U-4. The literal share on real transcripts.** The scene's generator has no context-dependent rows. *Move (M1a):* the recorded fixtures' share, counted, and what part of it is slices of a place. *Decides:* whether the slice proof is built. A real profile's share can be read later by the parent's real-day instrument from the `indexes` field (names and sizes only), with the owner's consent as for any real-day reading. *Verdict, M1a (2026-12-12, counted):* over every recorded fixture, literal is 0.8% of the index (0.5% to 2.8% each) and slices of a place are 9.4% of the literal, 0.08% of the index; the generator has none. The slice proof is not built.
- **U-5. Events with no row.** *Move (M4's entry):* count their literal bytes over the scene and the fixtures with workflows. Above a tenth of an index, they get a ticket of their own; this work does not change what they are. *Verdict (2026-12-15, `index-figures.test.ts` at `89af502d3`, counted, IX-28):* over the 8 MiB generator and every recorded fixture, events with no row keep 1,342 B of 2,137,044 B, 0.1% of the index, almost all of it the supplied `process.exited` (a rewind fixture adds one `boundary.rewind`); no anchor, `line:` line or branch notice occurs. `workflow.progress` is the one kind that grows: each delivery is a whole snapshot, of which the index keeps about 95 B per agent (about 23% of its JSON), so it grows as changes × agents. The recorded run (`pass2/workflow.jsonl` with `workflow-disk/`; its three snapshots reconstructed from the wire's `task_progress` frames) keeps 585 B, 1.0% of a fixture's index. A run of 20 agents and 200 changes, the recorded agent entry copied 20 times since no real workflow transcript is in the repo, keeps 375 KB, about 0.85% of the scene's 300 MiB index (about 44 MB). No ticket.
- **U-6. Does the pinned engine ever rewrite below a reader's cursor under the same inode without shrinking the file?** *Move (M1a, beside it):* a probe under `spikes/protocol-probe/`, run by the route in `spikes/protocol-probe/VM.md` (`vm-run.sh`, on a VM made for probes; never on a machine a person works on). It records the transcript's inode and size around a rewind, a removed record and a compaction on the pinned binary. Its output is recorded as a findings file, with a `.test.mjs` beside it that the `probes` gate runs. *Decides:* whether B-8's fingerprint guards a case that happens or one that is only possible, which U-2's relaxation needs to know; and whether a row rewritten under its own uuid (B-9) is real enough to need delivering again, which would be a change to what a reload sends and so a decision of its own.
- **U-7. The wake after much was appended.** A wake's cost is proportional to the bytes appended while dormant (IX-7), though only for the answers that need the suffix (IX-13). The scene appends little. *Move (M3):* the diagnostic's `bytesRead` and `waited` at each wake, and a unit test of the proportion. If a real reading shows wakes over the line for this reason, a slow catch-up while dormant is the next step, on a ticket.

## Acceptance & Verification

Stage 1 answers items 1 to 6, 7's first half and 11 to 13. Stage 2 answers 7's second half, 8 and 9, and 12 and 13 again. Item 10 is each landing's.

1. **The switch back is under 1 s.** On the measured lane, `e2e:load-diag`'s `followRelease.json` reads `switchBack.byKind.ordinary.clickToLiveMs.median` under 1000 for the 300 MiB session, over three valid ordinary cycles, each printed. Each of the three is `how: 'hit'` or `'caught-up'`.
2. **A released follow is not read whole, and does not make a reader wait for what it already knows.** Unit tests with a counting reader:
   - On an unchanged file, release, then show: the wake makes one stat and reads no bytes, and the seam is answered.
   - The next older page then reads only the rows of what its placement sizes: the page, the turn before it and a rewind's target, within the hard cap (K-16). Sizing that turn is not repeated by the page after it.
   - With k bytes appended while dormant, the wake reads exactly those k bytes.
   - With a large append while dormant and the catch-up held mid-read: a page before a cursor below the dormant end, the seam and a `seek` whose messages lie below it are answered before the catch-up ends; the newest window waits.
   - In every case no read begins below the lowest row the answer's placement names.
   - A dormant follow arms no timer and makes no stat or read until a wake (B-10): fake timers run past many periods of the stat timer and the watcher fires, and the counting reader stays at zero.
3. **Every answer is unchanged.** The differential suite of Design §9 passes: for every case, each answer's JSON text from the index equals the oracle's, but for §7's two differences: the lost set, cut by its rule, and an answer asked while a reload runs, where the answer compared is the one asked again after it.
4. **A file that broke the assumption is rebuilt, never mixed.** Unit tests: replacement, shrink, a rewrite under the same inode, a short read. Each ends in a reload named with its cause; no page holds a value from a row that failed B-8; the lost set is exactly the occurrences whose rows are gone or changed. An answer asked while the reload runs is B-12's not ready. Asked after it, each answer equals the oracle's log cut by the same placement functions with the lost occurrences' sizes set by B-6, and the lost events then left out.
5. **The budget holds and says what it did.** Unit tests: with dormant indexes summing over `INDEX_BUDGET_BYTES`, the least recently used is dropped, counted and logged, and its next show is a rebuild caused by eviction; a follow that is not dormant, a waking one included, is never dropped, and awake indexes never cause a drop; with every live history index summing over the budget and none dormant, nothing is dropped and `fs.index.overBudget` counts it (IX-21). The measured run reports the kept index's bytes after each release.
6. **The first read is not made slow.** U-2's bench prints its ratio, and `followRelease.json`'s `firstReadThrough` gives the absolute time. The spec's author reads both against the bar at M1c, and the reading or the relaxation it leads to is recorded here.
7. **No follow holds a log.** Heap rows nest: a follow's row holds its index's row and its resolver's, so the rows are never added. The cache is the service's and is in no follow's row. With S the sum of the `indexes` reports for a class's follows at the snapshot's moment:
   - *Stage 1, measured:* in `followRelease`'s owners reading with the 300 MiB session shown, the `QuietFollow` row is at most 1.2 × S (the fifth B-16 allows a report), and the `PageCache` row is at most `PAGE_CACHE_BYTES`. *Corrected 2026-12-14:* the charge is not a heap bound (§5), so this row is a measured check on the scene's transcript, not a consequence of the charge.
   - *Stage 2, measured:* the same for the `Follow` row.
   - *Unit, each stage:* two transcripts with the same rows and events, one with ten times the payload, give reports that differ only in `literal`. After Stage 2 a test asserts no production module imports the oracle. Acceptance 7's one exception is IX-18's fallback after a second throw (B-14, amended 2026-12-15): such a follow holds a log, and `fs.index.fallback` counts it.
8. **The same events reach the same receivers.** In shadow, every `session.eventBatch` and `fs.followState` an index-backed follow sends equals the oracle's, in order and in batch bounds, across the differential cases. The attention service's, the owner channel's and DL-62's suites pass untouched (`src/services/attention/`, `src/services/owner/`, `src/services/no-follow-attention.test.ts`, `test/services/unshown-follow-attention.test.ts`).
9. **A reader is never left waiting by a reload.** A newest-window read taken during a reload longer than the wait reaches a complete page with no further event from the transcript. The mechanism is M4's entry decision.
10. **The gates.** Class 1a green on the landing head; every Electron group green on its lane but for failures the base already shows. *Stage 1's deviation (2026-12-13, the spec's author):* the paid `*-live` groups are not run. Each is a paid engine run needing the owner's own word, and this change does not reach the engine wire; the differential suite and the shadow launch cover the follow. The class-1 groups run on the hosted lane, and the three that stay on the self-hosted Mac (`e2e:default`, `e2e:connectors-oauth`, `e2e:discover`) and the measured groups are booked through the measured lane's queue.
11. **Nothing is written, and nothing private is told.** Unit tests: a service over a store whose every write path fails still follows, releases, wakes and pages (B-7). A fixture whose lines carry a marked string is followed, released, woken, reloaded and compared in shadow with a difference forced; no probe entry, counter name or shadow log line holds the string (B-17; the pattern of `test/support/heap-summary.test.ts`).
12. **Nothing is worse.** The parent's acceptance 8: each landing's A/B/A of the measured scene against the master commit it merges onto shows no confirmed regression on a primary sampled metric, P-mem included. *Stage 1, met 2026-12-14:* at `b52f9bb6e` against `e77aa8e87`, all 57 compared rows "same", none flagged (M3's Progress, step 2).
13. **The shadow agrees in a real launch.** `e2e:load-counts`'s shadow launch (Design §9) ends with `fs.index.shadowDiff` at 0 and `fs.index.shadowChecks` above it. At Stage 2 the launch also shows and pages a session read from disk, so an event-delivering follow is compared.

**Verification call.** The spec: one independent review of the architecture and then of the execution section's buildability (IX-1), folded in on 2026-12-13. Each stage's branch: `doperpowers:review-code` at the xhigh rung, its panel, before the landing. Findings are weighed as the parent weighs them: what the change introduced and a person would meet is fixed; what was there before is logged once in `docs/tech-debt-tracker.md`.

**What these checks cost.** Item 1 is one `e2e:load-diag` run per reading on the measured lane, which is long. Item 12 is the longest: one `e2e:load-ab` per landing, and a flagged window run again. Item 3 is unit time. Item 6 is one `unit:darwin` job, and a field of the same `e2e:load-diag` run's `followRelease.json`. A looser item 3 (pages only, not every answer) would miss the placement fields, which are the part B-1 to B-3 do not cover.

## Execution

### Constraints on every milestone

- **Measured numbers come from the measured lane, through the existing queue** (`scripts/ci-gate.sh`). No executor runs the scene, Electron, an e2e group, a probe engine or a timing on a machine a person is working on, and none starts, signals or kills a MAWS process there. A focused vitest file is fine anywhere.
- **Additive first.** The index is built beside the log, then a path switches, then the log goes. No milestone leaves a follow that can answer neither way.
- **The oracle is not edited to match the index.** A difference is the index's defect, or one of the two recorded in Design §7: B-9's lost set, and not ready through a reload.
- **B-1 to B-18 bind.** A rule found wrong is brought to the spec's author before any divergence, not worked around.
- **Nothing private in the repository.** Probe files, heap snapshots and real transcripts are never committed; fixtures are synthetic or already recorded.

### Sequencing

M1a, M1b, M1c, the hold, M2 and M3 are Stage 1, on `ux-wave/switch-back`, one landing. M4a, M4 and M5 are Stage 2, on a branch cut from master after Stage 1 has landed and its measured reading is in this spec, one landing. Stage 2 does not start before that.

Inside a stage the milestones run in order, with two things beside the line. U-6's probe runs on its own machine while M1a is built. And M2's build may begin on the planning values while M1c's run is in the queue, but M2 does not fix the limits: the hold does.

### Plan of Work

#### M1a: the form, the rows and the table

**Goal.** The encoder and decoder (B-1 to B-4, B-18) with their property test. Rows that carry fingerprints. The occurrence table, filled at delivery for history follows, with its placement fields and its id map. The index's report (B-16).

**Observable result.** The property test green. Written into this spec: U-1's counted figures per row and per event over the generator and the recorded fixtures; U-4's literal share and the slices' part of it, with the decision on the slice proof; U-6's finding, from the probe run beside it.

**Exposes.** `encode`, `decode`, the table and the report, for M1b.

**Does not touch.** Any answer: nothing reads the table yet.

#### M1b: placing, materialising, reloading, and the shadow

**Goal.** Placement over the index (§4) and materialising (§5, with the cache at zero). B-8's check, B-9's re-pointing and the lost set, since a shown follow reloads in shadow. `Follow.snapshot` becomes asynchronous. The shadow switch and its comparison of every answer.

**Observable result.** The suite's M1b share green in shadow (acceptance 3, 4). U-3's list closed and written here.

**Exposes.** The index's interface for M2 (place, materialise, account). The shadow switch. A test-only `FsServiceOptions` field, `followIndex: false`, that builds no index, for the bench.

**Does not touch.** Which follow answers what: every answer is still the log's. Dormancy.

#### M1c: the bench, the diagnostic's rows, and one measured run

**Goal.** U-2's bench: `src/engine-host/fs/index-bench.test.ts`, guarded by `skipIf(process.platform !== 'darwin')` so `scripts/darwin-unit-files.sh` collects it; it prints its ratio and asserts none. The `indexes` field, `releases[].kept` written before a stop, `indexReports` in `load-release.ts`, and `TranscriptIndex` in `FOLLOW_CLASSES`. `followRelease` writes `firstReadThrough`, `releases[].kept` and `indexes` beside each owners reading into `followRelease.json` (K-22). One `e2e:load-diag` run at this head.

**Observable result.** Written into this spec: the bench's ratio and the scene's `firstReadThrough`; Q, S and the packing ratio; proposed values for `INDEX_BUDGET_BYTES` and `PAGE_CACHE_BYTES` with what each comes to in MiB for the scene.

**Does not touch.** `followRelease`'s waits (it only writes more): at this head a release still stops the follow and a switch back still reads through, so the step runs as it is.

#### Hold: the limits

The spec's author reads M1c's figures, sets the two limits and the packing fraction, reads U-2's ratio against its bar, writes all of it into this spec as Decision Log entries, and tells the owner what the trade comes to in MiB (IX-11). M2 fixes its constants after this.

#### M2: a history follow answers from the index

**Goal.** A history follow holds no log once its first read ends. Design §6's dormant and waking states with the owed list, §5's cache, the reload a wake triggers and the epoch re-read, §8's budget, §10's `wakes`, `evictions` and counters, and the shadow launch in `e2e:load-counts`.

**Observable result.** Acceptance 2, 5 and 11 green, and 7's unit check (two payloads, reports that differ only in `literal`), since the budget counts B-16's report; 3 and 4 green with the suite's M2 share and history follows answering from the index; 13 green. `load-release.ts` and `load-diag.ts` changed in the same commit range as the release (K-13).

**Does not touch.** Event-delivering follows, agent follows, tail-first follows.

#### M2b: packing the rows (IX-19)

**Goal.** The follower's row table held in columns, near §8's 64 B a row, with the resolver's decisions unchanged. The index's report (B-16) counts the packed rows.

**Observable result.** The differential suite green, its M1b and M2 shares, with the rows packed; the counted r per row on the generator and the bench's retained memory for the index-only arm, written here.

*Reading (2026-12-13, at `6b6e6f434`):* the suite green with the rows packed (1397 under the sweep). r on the 8 MiB generator 103.3 B a row live and 84.3 compacted at dormancy, against 528 before. The bench's production-shaped arm retains 42.5 MiB with the cache let go (median; 122.0 at M2), its report 42.4 MiB (B-16 at 0.998). First read on/off, ratios of medians, 1.369 at load 17.1 and 1.545 at load 21.0 from identical code, no verdict (IX-23). Projected for the real session at S-17's 180,632 rows: about 29 to 33 MiB dormant, which M3's `releases[].kept` measures against IX-22's 50 MiB.

**Does not touch.** What the resolver decides, what any follow sends, any answer.

#### M3: Stage 1 on the measured lane, and its landing

**Goal, in order.**

1. Acceptance 1, 5's report, 6's absolute time (`firstReadThrough`, the step's own `stepReadThrough`) and 7's Stage 1 half, all read from the `followRelease.json` of one `e2e:load-diag` run. B-16's check. U-7's reading. IX-22's tripwire: a packed dormant index (`releases[].kept`) for the 300 MiB session above 50 MiB returns the budget to the author.
   U-2 (IX-23, IX-24): the head's cold read, from `followRelease`'s eviction cycle (built before this run), against master's ordinary switch back's read-through for the same session, from a second `e2e:load-diag` at the master peer booked in the same span. Within 1.25 times master's, U-2 is met; over it, both figures go to the author. The bench's ratio is reported with its load, without a verdict.
2. Acceptance 12, the A/B/A. A `flagged` window is run again once, by the parent's rule; a second flag is a confirmed regression. A confirmed regression of the engine host's P-mem moves row packing into Stage 1 (IX-11): back to M2 for the packing, then this milestone again. A confirmed regression of any other primary metric returns to the design with the comparison.
3. Acceptance 10. The xhigh review. The landing.

**Observable result.** The readings in Progress, with the run's commit. A reading over the line is not a landing: it returns to the design with its `reads` and `wakes` entries.

#### M4's entry decision: the reader waiting through a reload

Before M4 builds. Today a newest-window read during a reload is answered from the log. Index-backed it is not ready (B-12), and a reload sends no first window again. The executor writes acceptance 9's test first, failing, and returns it to the spec's author with what the code shows of each route: `fs.followState`'s `following` after the reload bringing the reader back through a path the renderer already has (`eventsOnceKnown` in `src/renderer/src/transcript/source/ipc.ts`); the engine host sending the window again after a reload; the newest window held in the cache through a reload. The author decides, as a Decision Log entry. U-5 is read at the same point.

#### M4a: one owner of the follower's syncs (IX-29)

**Goal.** Every request that may read the transcript (a poke, a holder change, a page's failed check, a wake) records what it owes; one drain on the follower's queue owns what happens next and what it came to. While dormant it does nothing. Otherwise it stats, then reloads or reads forward, then makes the owed holder calls in the order told, never merged (IX-14). Before any step that maps rows it brings the agent listing up to date when the follow has slept since the listing was last caught up, so an awake poke costs what it costs today. It produces one outcome, decided by the last look at the file (a final drain that finds no file is `absent`, whatever an earlier reload in it did), from which the wake's kind and readiness follow.

**Observable result.** The tracker's Board 1045 rows on an invalidation queued while waking and on a final absent drain closed, each by a test that failed before the change, and marked closed in the tracker citing M4a. The differential, dormancy and chain-follower suites and the index sweep green, otherwise unchanged. `follow.ts` split here or in M4, whichever moves settled code.

**Does not touch.** What a follow sends, what any answer holds, who is released.

#### M4: no follow holds a log

**Goal.** Event-delivering follows, agent follows and tail-first follows are index-backed. What they send is unchanged (B-13), the first window pinned (§5), the service's own events in the oracle's order (K-17). The entry decision's mechanism (IX-27): an index answer asked while a reload runs waits for it up to `SNAPSHOT_WAIT_MS`, every follow's, history follows included; and the renderer's remote poll. The oracle moves to test support, and `followIndex: false` then selects it there. Row packing, if the hold called for it and Stage 1 did not already take it.

**Observable result.** Acceptance 7's unit half again, now for every follow, with the import test; 8 and 9 green; 3 and 4 green with the suite's M4 share; 13 green with a session read from disk in its launch.

**Does not touch.** Who is released and when (Design §11).

#### M5: Stage 2 on the measured lane, and its landing

**Goal, in order.** Acceptance 7's Stage 2 half; acceptance 1 and 6 read again, since both paths changed. Acceptance 12, with M3's loop: a confirmed P-mem regression returns to M4 for packing if it was not taken, and any other to the design. Acceptance 10, the xhigh review, the landing, Outcomes written.

### Concrete Steps

All from the worktree's root. The measured commands are the parent's (its Concrete Steps).

One file while iterating:

    pnpm vitest run src/engine-host/fs/<file>.test.ts

Class 1a, at every milestone's head:

    scripts/ci-gate.sh . --gates static,unit,probes

U-2's bench, a ratio in one job (M1c):

    scripts/ci-gate.sh . --gates unit:darwin

U-6's probe (M1a), on a VM made for probes, from `spikes/protocol-probe/` there, as `VM.md` sets out:

    ./vm-run.sh --prefix <you> --out /tmp/<you>-fixtures run <the probe's script>

The shadow launch (M2, M4):

    scripts/ci-gate.sh . --gates e2e:load-counts --runner macos

The diagnostics, on the measured lane (M1c, M3, M5):

    scripts/ci-gate.sh . --gates e2e:load-diag --runner macos
    gh run download <run id> -n measured-e2e-load-diag -D test-results

then in `followRelease.json`, under `test-results`:

    switchBack.byKind.ordinary.clickToLiveMs.median   under 1000 (M3, M5)
    switchBack.perSwitch[].how                        hit or caught-up on ordinary cycles
    switchBack.perSwitch[].bytesRead
    releases[].kept
    owners.before, owners.after, each with indexes    Q and S for the ratio (M1c); the rows of acceptance 7 (M3, M5)
    firstReadThrough.ms                               U-2's absolute time (M1c, M3, M5)

The probe's own lines are not in the artifact (K-22); everything read here is in that file.

A landing's comparison (M3, M5), base against tested against base. The wire's minor does not move, so the peer is named exactly:

    scripts/ci-gate.sh . --gates e2e:load-ab --runner macos --peer-exact <the master commit merged onto>
    gh run download <run id> -n measured-e2e-load-ab -D test-results
    node scripts/load-compare.mjs test-results/load/summary.json

The artifact's root is `test-results`, so `-D test-results` is what puts the fresh `summary.json` where `load-compare` reads it (S-15).

A `flagged` window is run again once, as the parent's Concrete Steps say (`e2e:load-ab-stream` for a stream window; `e2e:load-ab` whole for `cool`, P-mem or P-heap).

A landing:

    scripts/ci-gate.sh . --gates all --runner macos

then its comparison as above, then `doperpowers:review-code` at xhigh on the landing's range, then the pull request.

### Interfaces and Dependencies

- **`FileReader`** (`chain-follower.ts`) stays the one read interface (B-7). `FsServiceOptions.openReader` is how tests count.
- **`HistoryRequest` and `HistoryPage`** (`follow.ts`) keep their fields. `Follow.snapshot` becomes asynchronous in M1b; its callers already return promises (K-11).
- **`FsServiceOptions.followIndex`**, test-only: `false` builds no index (M1b to M3), and after Stage 2 selects the oracle from test support. No setting and no environment variable reaches it.
- **Probe entries** as Design §10 names them: the `indexes` field, `wakes`, `evictions`, the new fields of `reads` and `releases`, the `fs.index.*` counters. `load-release.ts`'s `ReleaseLine` is their type on the reading side.
- **Test switches:** `MAWS_E2E_FOLLOW_SHADOW` (B-15), beside `MAWS_E2E_FOLLOW_RELEASE_MS`.
- **Constants** in `src/engine-host/fs/service.ts`, beside `FOLLOW_RELEASE_MS`: `INDEX_BUDGET_BYTES`, `PAGE_CACHE_BYTES`.
- **Class names:** `TranscriptIndex` and `PageCache`, listed in `FOLLOW_CLASSES` (`test/support/load-release.ts`), so a heap snapshot's owners count them apart from `Follow` and `QuietFollow`.
- **Depends on:** the parent's `shown` half of `host.interest` (landed), `e2e:load-diag`'s `followRelease` step and its shortened grace, `e2e:load-counts`'s scene and probe, `scripts/heap-owners.mjs`, `scripts/load-compare.mjs`, `spikes/protocol-probe/vm-run.sh`.

## Decision Log

| Id | Decision | Strongest alternative, and why it lost | Who, when |
|---|---|---|---|
| IX-1 | Verification. This spec gets one independent review: the architecture first, then the buildability of the execution section. It is by `doperpowers:adversarial-reviewer`, or, while that agent's model cannot run here (2026-12-12), by fresh-context reviewers of another model. Each stage's branch gets `doperpowers:review-code` at the xhigh rung before it lands. No build starts before the spec review is folded in. | A review of each milestone at medium only. The index replaces the source of every history page, and a wrong page is silent; the panel's separate lenses are what a silent defect needs. | the ticket's Next line; this spec, 2026-12-12 |
| IX-2 | A follow keeps an index of its event occurrences in place of the whole parsed log; pages are read from their byte ranges on demand, with a small cache. Stage 1: quiet follows, where release keeps the index and the switch back and the seam are answered from it. Stage 2: shown follows and event-delivering follows on the same index, with no change to who receives events. Keeping the index across restarts is deferred. | **A, keep the index on release and today's structure otherwise.** The lowest risk; but a shown follow would still hold its whole log, so only the switch is fixed and memory is not. **B, a stored index** in a store MAWS owns (never beside the transcript: C4). It helps a restart, but adds versioning, validation, privacy and cleanup; it is a storage tier for this index, not a rival to it, and may follow. | the owner, on the ticket, 2026-12-12 |
| IX-3 | The equality target is today's `Follow` kept alive since the same first read, compared as JSON text, for every answer. IX-14 says when that follow is poked. | A fresh fold of the file as it stands (what a release shows today). By K-5 a fresh fold is not a function of the file: sidecar metas, holders and ownership answer differently later. Preserving the first fold is both stricter and what a shown session already has. | this spec, 2026-12-12 |
| IX-4 | An occurrence is rebuilt from a recorded form and its row's bytes, under B-1 to B-4 and B-18: values proven equal at encode time are left to the line, everything else is kept. | **Replay.** Keep per-row ranges and checkpoints of the mapping context, and run the mapping again from the nearest checkpoint. The smallest index. But its equality rests on capturing every input of a mapping with two dozen context fields and three outside lookups, and on keeping that capture right through every later edit to `backfill.ts`; one missed input is a wrong page nobody sees. The form's equality is a property of an encoder and a decoder alone. **Events kept as objects with only long text removed.** Simple and exact, but an object per event is most of the log's cost on a dense transcript. | this spec, 2026-12-12; B-18 from the architecture review, 2026-12-13 |
| IX-5 | Stage 1 covers every history follow, shown or dormant: once its first read ends it answers from the index and holds no log. The log stays beside an index only under `MAWS_E2E_FOLLOW_SHADOW`. Stage 2 is event-delivering follows, agent follows and tail-first follows. The spec's author tells the owner of this move of the stage boundary. | **Answer from the index only after a first release, the log answering until then and the index riding beside it** (this spec's first reading of the ruling). It kept the new path to released sessions. But a shown long session would hold its log and its index in production, 25 to 70 MiB more for the scene's longest, and the comparison that was the reason to keep both runs only under a test switch. It would likely have made Stage 1's own A/B/A flag P-mem. The risk it guarded is carried by the sequence: nothing is served from an index before M1's suite is green and U-3 is closed, and a real launch is compared in shadow (acceptance 13). **Its cost** (IX-17): for every shown history follow, older pages and the seam answer "still reading" through a whole reload, where the log answered, and the pager asks again each second. Reloads come only from a replaced or shrunk file, a changed row or a re-fold; they are rare, and each is bounded by one whole read. | the architecture review's finding; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-6 | An index lives while its session is in interest. Only history follows go dormant. | Keep the index of a session whose tab was closed, for a faster reopen. Its cost has no bound the person controls; open tabs do. A cold open already answers from the file's end. | this spec, 2026-12-12 |
| IX-7 | A dormant follow is not poked; a wake reads what was appended. | A slow catch-up while dormant, so a wake is always instant. It spends parse time on sessions nobody shows, which the parent's M12 exists to stop. U-7 watches for the case that would bring it back, and IX-13 takes most answers off the wake's path. | this spec, 2026-12-12 |
| IX-8 | A reload keeps the occurrence table whole and points each earlier occurrence at its row in the fresh read; occurrences whose rows are gone or changed are lost, left out of pages and counted. A lost occurrence keeps its position, id, fields and any measured size, so every cut is made as before. F-2 ruled the lost set acceptable (IX-12). | A new index from the fresh read, dropping the old. Simpler, but the events a reload sends are computed against what was delivered before (K-7), so pages from a fresh fold would disagree with events the reader already holds (the same record under two ids). Keeping lost payloads is not possible without holding them, which is what this work removes. | this spec, 2026-12-12; the size rule from the architecture review, 2026-12-13 |
| IX-9 | Each row carries a fingerprint over its whole line, checked on every re-read (B-8). | Today's check alone (the line parses and carries the uuid). It misses a row rewritten in place under the same uuid, and a form applied to different bytes yields a wrong or malformed event. U-2 may relax the fingerprint to a sample, with U-6's finding. | this spec, 2026-12-12 |
| IX-10 | No wire or schema change; not-ready answers reuse today's three shapes (B-12). | A new "index" page shape or a cursor carrying offsets. Nothing needs one, and every reader would have to learn it. | this spec, 2026-12-12 |
| IX-11 | F-1. `INDEX_BUDGET_BYTES`, `PAGE_CACHE_BYTES` and the packing rule keep their planning values until M1c proposes counted ones (U-1, U-4). At the hold before M2 the spec's author sets them, writes them here, and tells the owner what the trade comes to in MiB. Memory moves both ways in Stage 1 (IX-5): a shown history follow sheds its log, and a released one keeps its index where today it keeps nothing. Each stage's landing also meets the parent's acceptance 8: its A/B/A shows no confirmed regression on a primary metric, P-mem included (a step of M3 and of M5). If Stage 1's comparison confirms a regression of the engine host's P-mem, packing the rows moves from M4 into Stage 1. *At the hold (2026-12-13):* the A/B/A's P-mem check is blunt. The measured baseline of DL-66 (#1050) puts a spread of about 293 MiB on `cool`'s engine-host and MAWS memory rows, so a regression under that cannot be seen there (#1164 is the ticket for a steadier reading). Stage 1's real memory check is the direct one in `followRelease.json`: `releases[].kept`, the `indexes` reports, and the owners rows (acceptance 5's report, 7's Stage 1 half, B-16's check). | Set the budget now from the planning figures. They span more than four times (25 to 110 MiB for one session), and a budget too low brings back the loading state the work removes. A budget too high spends the memory M12 returned. A counted figure costs one milestone of waiting, and M2's build can start on the planning values. | the spec's author (ux-wave), 2026-12-12; its memory text and the hold after IX-5 and the buildability review, 2026-12-13 |
| IX-12 | F-2. B-9 stands. Occurrences whose rows the engine removed or rewrote are lost at a reload. They are left out of pages and counted. Their positions and every other event's id and order are unchanged. This is not read as a change to X1, and no charter entry is made. | Keep the payload of rows already delivered, so pages keep them until the follow is made again, as an unreleased log does today. That is the payload this work exists to stop holding. Today, too, a release followed by a switch back (every two minutes unshown, parent M12) reads the file again and shows only the history it now holds. So a person already sees the lost set's behaviour after every release, and the index makes it no more frequent than a reload. U-6 says whether the pinned engine ever does this. | the spec's author (ux-wave), 2026-12-12 |
| IX-13 | A wake does not make every answer wait. A page before a cursor below the dormant end, and the seam and `seek` when their message is found below it, are answered from the index as it stood, while the catch-up and the owed holder work run on the queue. Only answers that depend on the suffix wait. | Every request waits for the wake, then is answered. One rule and no cases. But positions below the dormant end are final (K-7), so the wait buys nothing for them, and after a long absence it would put a catch-up of many MiB in front of a scroll through history that never needed it. | the architecture review's finding; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-14 | The oracle is poked whenever the index reads, with the outside answers of that moment. Holder changes told to a dormant follow are kept as an ordered list and replayed at wake, each as the call it was, never merged; the oracle is told on the same schedule. | The target as first written, "the same pokes", with the owed changes merged into one flag. It left open what the oracle does while the index is dormant. A list is chosen over a flag because the wake then makes exactly the calls the oracle is given, one for one, with nothing to prove about which merges are safe. It does not bring the past back: a replayed call reads the registry at wake (`noteHolders`, K-10), so for a holder that came and went while dormant and wrote nothing, the list arms no exit and behaves as a merged flag would. Equality holds because the oracle replays the same way. | the architecture review's finding; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-15 | Races are settled by four rules. A row that fails B-8 after the epoch moved is read again once and is no cause for a reload; a second move during that retry answers not ready. A request marks its follow waking when it is taken, so the budget cannot drop it before its wake. A wake that finds no file leaves the follow as a poke leaves one today. A path change reaches a dormant follow at once. | Let a failed row always reload, and let the budget see a follow as dormant until its wake's work begins. The first turns one reload into two whenever a page read spans it. The second drops an index a request is already waiting on, which answers a switch back with the loading state the index exists to remove. | the architecture review's finding; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-16 | M1 is three milestones (M1a the form, rows and table; M1b placing, reloading and the shadow; M1c the bench and the measured run), with a hold after them where the author sets the limits. The differential suite's cases are listed by the milestone that first runs them. The reader waiting through a reload is M4's entry decision. | One M1 and limits fixed by M2. One milestone held the encoder, the placement, the reloads, the diagnostics and a measured run, which is more than one executing context, and its measured run could not have recorded what the packing rule reads. Limits fixed inside M2 would have been set by whoever was building, without the owner hearing the trade. | the buildability review's findings; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-17 | Not ready through a reload is the second allowed difference from the oracle, beside B-9's lost set. An index-backed follow answers B-12's not-ready shapes while a reload runs; the shadow counts those apart and compares the answer asked again after it. | Keep answering through a reload, as the log does today (K-21): from the cache, or from the old byte ranges while the fresh read runs. The cache holds only what happened to be read, and the old ranges are another file's bytes after a replacement or a shrink, so it would answer some pages and not others by accident of cause and cache. One rule every reader already handles (a first read answers the same way) is worth a second or so of "still reading" on a rare event. | the confirming review's finding; ruled by the spec's author (ux-wave), 2026-12-13 |
| IX-18 | M1a's readings, ruled. The tool-use-id pool and the columns' and arena's doubling slack are trimmed in M1b or M1c, toward about 45 B an occurrence, before the hold reads the figures. If M1c's measured ratio confirms the projected one (near 0.33), the hold moves row packing into Stage 1, so M2 is built for a packing step to slot in before M3 without rework. The slice proof is not built (U-4). An index that throws outside the check: through M1 it is let go with one log line, counted as `fs.index.dropped`, and the follow answers from its log; from M2, where no log is left, the follow is stopped and read again, a rebuild named in `wakes` with cause `index-error` and counted. *Amended 2026-12-14 (the branch's xhigh review):* the read-again happens once per session. If the follow made by a read-again throws from its index again, that follow is rebuilt with no index (as before M2: it answers from its log), logged once and counted as `fs.index.fallback`, so a deterministic index fault cannot make every page retry read the transcript again. | Hold the packing decision to M4 regardless, as §8's rule first said. A dormant index near 120 MiB a long session fills the planning budget with two, and would likely flag the engine host's P-mem in Stage 1's own A/B/A (IX-11). | the spec's author (ux-wave), 2026-12-12 |
| IX-19 | Row packing moves into Stage 1, as its own step (M2b) after M2 and before M3: the follower's skeletons held in columns rather than an object per row, with what the resolver decides unchanged (§11) and the differential suite proving it. Counted at 300 MiB of the scene's generator on unit:darwin (run 49084615946, `61899a73c`): the index-only follow retains 121.9 MiB, its report 120.8 MiB (B-16 holds at 0.991), of which rows are 96.6 MB; packed near §8's 64 B a row, a dormant index comes near 35 MiB. It also shrinks a live follow's skeletons. | Keep packing in M4 by §8's rule, read on the measured ratio. The counted figures already settle it: rows are four fifths of the index, two dormant long sessions would fill the planning budget, and Stage 1's own A/B/A would likely flag P-mem (IX-11). | the spec's author (ux-wave), 2026-12-13, provisional hold ruling |
| IX-20 | U-2's bar is aimed at by turning the matching dial down in M2: match whole subtrees by identity and long strings, keep short leaves literal, and report the first-read ratio and the literal share at each setting tried. If no setting reaches 1.25 on/off with literal under about a tenth of the index, the best setting stands and the author records a relaxed bar with its reason (only a cold first read pays it, and tail-first serves the newest window during that read, K-14). The fingerprint is not sampled: its cost was within the noise (fingerprint/off 0.915), and B-8's full check stays. | Sample the fingerprint, U-2's second fallback. It would buy nothing measurable. The bench at `61899a73c` put the index-only first read at 1.44 on/off (medians; 1.46 on minimums), with nearly all the cost in encoding. | the spec's author (ux-wave), 2026-12-13, provisional hold ruling |
| IX-21 | What the budget weighs. Drops are decided on the sum of dormant indexes' reports only, so `INDEX_BUDGET_BYTES` bounds what unshown sessions hold, which was F-1's question. `fs.index.overBudget` counts, once per crossing, when the reports of every live history index sum past the budget and no dormant index is left to drop; it is diagnostic only, since a shown session's index is the price of showing it and replaces a larger log. B-11 and acceptance 5 say so. | Sum every live history index and drop dormant ones until that total is within the budget (what M2 first built, the only reading under which B-11's excess clause, as first written, could fire). A large shown session would then evict small dormant indexes and bring the loading state back on their switch back, the state this work removes. | the spec's author (ux-wave), 2026-12-13, raised by M2's executor |
| IX-22 | The hold's limits, on counted figures (the bench at `61899a73c`, run 49084615946: the index-only follow of the scene's 300 MiB transcript retains 121.9 MiB, its report 120.8, B-16 at 0.991). `INDEX_BUDGET_BYTES` = 256 MiB: after M2b's packing a dormant index for that session is expected near 35 MiB (IX-19), so the budget keeps about seven sessions that long instant on switch back, and smaller ones in proportion; unpacked it would keep two, and no build ships before M2b. If M3's measured run shows a packed dormant index (`releases[].kept`) above 50 MiB for that session, the budget returns to the author. `PAGE_CACHE_BYTES` = 64 MiB, the planning value kept, floor 32 MiB: it caps materialised pages of shown sessions (dormancy releases a session's entries), is reached only in heavy scrolling back, and a miss costs one window's read; M3's `PageCache` owners row is its first counted figure. The packing rule's ratio is not read: IX-19 decided packing on the counted share of rows. The owner was told the trade in MiB. | Wait for M1c's measured run. It adds `firstReadThrough` and the real scene's kept bytes, but neither changes these two values, M3 reads both again at the packed head, and the self-hosted lane's link was down with no span promised. | the spec's author (ux-wave), 2026-12-13 |
| IX-23 | U-2 is decided at M3, on the measured lane, like for like: the head's `firstReadThrough` (the step's own read, `stepReadThrough`) for the scene's 300 MiB session against master's first read-through of the same session, measured in the same span. The bar stays 1.25 times master's. Within it U-2 is met; over it both figures come to the author, who rules between a relaxed bar with IX-20's reason (a cold first read only, tail-first serving during it) and more encoder work. The bench stays a regression check: its ratio is reported at M2b and M3 with the runner's load, without a verdict. Reasons: the bench's spread between runs (1.20 to 1.57 at loads 12 to 21) is wider than the bar's margin, so it cannot decide 1.25; a cold first read's wall time in the real scene is what the bar stands for and what a person waits on; and M2b's packing changes the cost the bar measures (allocation and GC during the build), so a verdict at M2 would read code that does not ship. | Accept on the bench's minimums, which picks the reading that agrees and still sits on the noise. Or record a relaxed bar now, which lowers the bar before the real figure exists. | the spec's author (ux-wave), 2026-12-13 |
| IX-24 | U-2's cold read at M3 comes from an eviction cycle. `followRelease` gains a cycle where the dormant index is dropped through a test seam (read under `MAWS_E2E=1` only, by B-15's rule), with cause `eviction`, the path a person meets over the budget, so the next switch back rebuilds after quiet. Its `readThroughMs` and clickToLive are the head's cold figures; master's ordinary switch back is a whole cold read (its release drops everything), so the master peer's `e2e:load-diag` in the same span gives the like-for-like figure. The bar is 1.25 times master's on `readThroughMs`, with clickToLive reported beside it. It also measures the loading state after an eviction, which nothing measured before. *Read at M3 (2026-12-14):* 1993 ms against master's ordinary median 1821 ms, 1.094 times; U-2 met. | The launch's first read-through, which always overlaps the scene's build (S-17), so it is never a quiet cold read. | the spec's author (ux-wave), 2026-12-13 |
| IX-25 | A first read does not fill the page cache: once the first read is through, a non-dormant follow puts what it delivers as it passes, and at the first read's end the newest window's events enter (§5). On a long transcript a first read's puts churn about 28 MiB of real heap through the 64 MiB charge, and nearly all of it is pushed out again before anyone reads it; the production-shaped bench arm (a `QuietFollow` with its `PageCache`) read 1.71 on/off and 1.80 on/fingerprint at `da7bea69e` (load 12.2) with every event put. After the change, at `2a7783c32` (unit:darwin run 49208407945, load 12.8, no verdict): on/off 1.207 as a ratio of medians and 1.389 as a ratio of minimums (each arm's fastest round; the two ratios differ, neither is swapped), on/fingerprint 1.303 of medians; retained 124.2 MiB with the cache held, 122.0 without, the cache holding 4.5 MiB of charge. The same bench then found every newest-window answer from the index taking about 1.2 s at 300 MiB, because placement's cron history walked every occurrence's fields from the columns; §2's lookups were added for cron history and an agent's slice (`2f89b127e`): the first index answer fell from 1.2 to 1.8 s to 32 to 81 ms, and a cached newest-window read from 296 ms to 1.2 ms, against about 150 to 290 ms on today's log path, which still walks (unit:darwin, loads 18.1 and 14.0). Answers are unchanged: the cache is never the truth. | Every delivered event enters during the first read, as §5 was first written. Or a bounded put-through of the last 64 MiB's worth during the first read, which still pays for puts that a later window pushes out and needs a size known only at the read's end. | the spec's author (ux-wave), 2026-12-13 |
| IX-26 | A row read the file refuses (an I/O error such as EIO, EMFILE or EACCES) answers B-12's not-ready shape, counted as `fs.index.unreadable`, and neither lets the index go nor reloads; the reader asks again. B-12 lists it as its fourth case. §6's no-file row already treats an unreadable page as not ready; this is the same answer for a file that is there but refuses the read. | Treat it as the index throwing (IX-18): let the index go and read the whole transcript again, which meets the same error and turns a transient refusal into a rebuild. Or pass the error to the IPC, which the pager does not retry. | the spec's author (ux-wave), 2026-12-13, from M2's review |
| IX-27 | Acceptance 9, the reader through a reload: route 1. A reader waiting through a reload is brought back by the `fs.followState` `following` the reload ends with, which the renderer's session source (`eventsOnceKnown`) and child source already ask again on; no wire change. (a) An index answer asked while a reload runs waits for it to end up to `SNAPSHOT_WAIT_MS`, as a read waits for a wake, then is cut and answered complete; past the wait it is B-12's not-ready. History follows too, an improvement on Stage 1's IX-17. The shadow compares the answer after the wait with the oracle at the same cut (IX-17). (b) The session source, reading another machine's session, asks again every `REMOTE_FOLLOW_POLL_MS` while its last answer was empty and incomplete, and stops at the first complete one; not a standing poll for every remote session shown. `fs.followState` does not cross the machine link, and a reload that delivers nothing sends no batch, which is what brings a remote reader back after a first read (K-19). §11 allows this one renderer change. The relay store's one `agentEvents` read (`relay-store.ts`) goes to the tracker: it needs a reload longer than the wait while a relay to that child is in flight. | **Route 2, the window sent again after a reload:** re-sent batches reach every receiver of `session.eventBatch` (the attention service, the owner channel, the spine mirror), breaking B-13, acceptance 8 and the Purpose's "who receives events, and which events, does not change"; and the renderer reads a batch only as a sign to ask again. **Route 3, the newest window held in the cache through a reload:** the shared LRU answers only by chance (IX-17), and pinning every follow's window for its life brings back log memory for every follow. **For (b), `fs.followState` forwarded across the machine link:** it changes the link's surface between machines of mixed versions to serve one reader, where a bounded poll follows the child source's existing precedent. | the spec's author (ux-wave), 2026-12-15 |
| IX-28 | U-5: events with no row get no ticket. They are 0.1% of the index over the generator and every recorded fixture; `workflow.progress`, the one kind that grows, projects to about 0.85% of the scene's index for a run of 20 agents and 200 changes, a figure from the recorded agent entry copied 20 times, since no real workflow transcript is in the repo (U-5's verdict). | A ticket now. The share is two orders of magnitude under the tenth-of-an-index line, and its cost grows only with workflow churn. | the spec's author (ux-wave), 2026-12-15 |
| IX-29 | M4a, before M4: one owner of the follower's syncs and their outcome. Entry points (a poke, a refold, a page's failed check with its epoch, a holder change, a wake) only record what is owed; IX-14's ordered, never-merged holder calls stay. One drain on the queue does nothing while dormant and otherwise stats, reloads or reads forward, then makes the owed calls; it brings the agent listing up to date before any step that maps rows when the follow has slept since the listing was last caught up, so awake pokes cost what they cost today; it produces one outcome, decided by the last look at the file. It replaces the three `admit` predicates, `Follow`'s `owed`, `owedInvalidate` and `sleepAsked`, the wake's hand-built sequence and its kind derivation, the `prepare`, `force` and `stat` parameters threaded through `syncHere`, `refoldHere` and `sync`, and `reloadOwed` set and cleared in several places. Each tracker row it closes gets a test that failed before it and is marked closed citing M4a; behaviour is otherwise unchanged, with the differential, dormancy and chain-follower suites and the index sweep green; M4a has its own milestone review before M4 starts. The `follow.ts` split (tracker) goes in M4a or M4, whichever moves settled code. | Leave the wake as it is and patch its rows. Every review round of Stage 1 found a new variant at the same edges (the confirming review's R2, R3, R4, R9; wave C's review's two tracker rows): the rule that the listing is caught up before rows are mapped had three owners (the service's `pokeFollows`, the wake, and none for a page's failed check), and outcomes two. M4 would add a fourth `admit` for event-delivering follows' page checks. | the spec's author (ux-wave), 2026-12-15 |
| IX-30 | The first window's pins have a shared budget, `PIN_BUDGET_BYTES` = 32 MiB, beside `PAGE_CACHE_BYTES`. Nothing bounds how many event-delivering first reads run at once (one per session whose history is asked, many at a launch), and each pins up to the hard budget's row bytes outside the cache. Past the budget a first read pins nothing, and its first window is read from the file when it is placed, as any answer is; a pin is given back at the first `following`, at `stop` and at release. The probe carries the pinned bytes, a peak (`fs.index.pin.peak`) and the first reads refused a pin (`fs.index.pin.refused`); `followRelease.json` carries the peak for M5's `load-diag`. A refused pin costs one read of the window's rows when it is placed, about 30 ms at the scene's newest window (Stage 1's newest-window read outside the seam, 31.8 ms); the budget's worst case comes with the heaviest load, a launch opening many sessions, on top of the 64 MiB page cache; two hard windows still cover the usual case, a window far under its hard bound. The pin counts row bytes, not heap, as §5's cache charge does (the tracker's row on the cache's charge). Revisit: if M5's `load-diag` shows `fs.index.pin.refused` above zero in the scene and a first window delivered measurably slower for it, the author revisits the value with that reading. *Amended 2026-12-15 (M4's review wave, the spec's author):* a pin is charged by `jsonFloor`, the same lower bound on each event's JSON size it evicts by, so the budget counts what the pins hold and 32 MiB stays two hard windows; one follow's pin holds at most the hard budget on that measure (and the event that crosses it), where the text above says row bytes; still a size, not a heap bound (the tracker's row on the cache's charge). Rejected: the row-byte charge, which would refuse exactly the long sessions whose rows carry fields no event uses, the sessions the pin exists for. | **64 MiB:** doubles the transient peak to save a read of about 30 ms per refused first read. **No pin:** adds that read to every first read. | the spec's author (ux-wave), 2026-12-15 |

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

What the two reviews of 2026-12-13 found that this spec's first writing had missed:

- **S-11. The first writing would have raised memory where it meant to lower it.** A shown history follow held its log and its index until its first release, and the comparison that justified holding both had no caller outside unit tests. Hence IX-5 and acceptance 13. No unmeasured group paged history through the engine host with the probe on, so the shadow launch's scrolling is new.
- **S-12. Placement reads more, and ids derive less, than it said.** A window's walk sizes the turn before it (K-16), so "only its own rows" was wrong. Cron history returns results and turn starts as well as calls. Some ids do not derive from their source row (K-18), so a lookup by derivation alone would have refused valid cursors.
- **S-13. Order and time were underspecified.** The oracle's pokes during dormancy (IX-14); the order of holder changes (K-10); a wake that made every answer wait while its own text said pages do not (IX-13); a row failing because a reload had moved it; an eviction between a request and its wake; a wake that finds no file, and the path change that rides inside the poke's predicate (K-20) (IX-15); the service's events outside the queue (K-17); the first window's place before `following` (K-19).
- **S-14. "The same object" is a proof only while nothing is mutated** (B-18), and JSON's own rules decide what "identical text" means (B-4). The cache's cap had no unit; a lost occurrence had no size; the row estimate left out the delivery counts and the sets; a tail-first follow is a `QuietFollow` and would have been switched in Stage 1 by its class.
- **S-15. What the confirming review found.** Today's follow answers through a reload (K-21), so not ready there is a second difference, not a detail of B-12 (IX-17). A replayed holder call reads the registry at wake, so IX-14's first reason was wrong though its rule stands. The probe's lines never reach the measured artifact (K-22), so every reading has to be in a diagnostic's JSON. And the download line needs `-D test-results` for `load-compare` to read the fresh file; the parent spec's Concrete Steps carry the same line without it, which is left for its author.
- **S-16. One id delivered twice in one log** (M1b, SSFSKIM/MAWS#1163). A peer delivered while idle and waiting for the next turn, then a fork away and a flip back, puts `user.message b2` and `peer.message b2#1` into the log twice under the same ids: the differential case "a sminos bridge: words into a running turn, an interrupt and its cut, a peer delivered while idle and waiting for the next turn" in `src/engine-host/fs/index-differential-mapping.test.ts`. It predates this work. The index mirrors the log's last-occurrence-wins position, so the shadow agrees; the fix is the resolver's, on that ticket, not this branch's.
- **S-17. The real scene is smaller and faster than the bench** (M2's early measured run, `e2e:load-diag` at `3b3e6a4e0`, 2026-12-13, green). Ordinary switch backs: clickToLive 42.3, 42.1 and 39.8 ms (median 42.1, against 1.6 to 1.8 s before), all five hits with 0 bytes read, served from the index's seam. The 300 MiB session's index: 180,632 rows, 270,802 occurrences, 0 lost; rows 56.60 MiB, occurrences 11.43, literal 2.07, resolver 3.59, 73.70 MiB in all, kept whole across five releases. That is about 328 B a row against the generator's 528, so the bench's 120.8 MiB overstates the scene; packed near 64 B a row this session's dormant index comes near 28 MiB, under IX-22's 50 MiB tripwire, and the limits stand. B-16: the `QuietFollow` row 67.6 MiB against S 73.75 MiB, the reports about 9% high, within the fifth. The engine host's footprint about 178 MiB around the release. Its `firstReadThrough`, 5603 ms, began while the launch was built and is not a U-2 reading (IX-24); that head also carried the page cache's quadratic eviction (a first read's puts walked deleted map slots), fixed in `da7bea69e`, so the figure is not the index's cold cost.
- **S-18. M3's measured run shared its machine with a cleanup** (2026-12-14). Another lane deleted about 17.5 GB of checkouts on the self-hosted Mac from 09:06 to 09:10Z, during the head's `e2e:load-diag`. Every figure read from that run falls after it (the launch's first read ended 09:11:04Z, the step began 09:12:13Z), so the run was not repeated.
- **S-19. The A/B/A came near another lane's cleanup** (2026-12-14). Another lane's cleanup ran on the self-hosted Mac from 14:48:29 to 14:48:57Z, before the `e2e:load-ab` job began at 14:49:52Z. No sampled window overlapped it and none was voided.

## Outcomes & Retrospective

### Stage 1 (2026-12-14, `ux-wave/switch-back`, code at `abcfd73ae`)

**What it does.** A history follow (the quiet follow of a session MAWS runs) holds an index and no log once its first read ends, answers every page, the seam, `seek`, cron history and agent slices from it, and keeps it dormant when released. On the measured lane at the landing head (`abcfd73ae`), the scene's 300 MiB session switches back in 43.7 ms median (three ordinary cycles, every one a hit with no byte read; 40.9 at `b52f9bb6e`), against 1.6 to 1.8 s before; its dormant index is 29.64 MiB, kept whole across six releases, where the log the `QuietFollow` held on master read 292.4 MiB. A cold read after an eviction costs 2055 ms, 1.13 times master's whole read of the same session (1993 ms and 1.094 at `b52f9bb6e`; U-2 met at both). The A/B/A against master found nothing worse. Event-delivering, agent and tail-first follows are untouched: they are Stage 2's.

**Against the purpose.** Both costs the Purpose names are gone for sessions MAWS runs: no loading state on the switch back, and a session's memory grows with its index, not its content. The budget (IX-21, IX-22) keeps about seven sessions that long instant on switch back.

**What the plan did not foresee.**
- *The bench was the wrong instrument for a verdict* (IX-23). Shared runners moved the first-read ratio between 1.20 and 1.57 from identical code; the measured cold read decided U-2, and the eviction cycle (IX-24) was the only way to get a quiet cold read on the head at all.
- *Packing moved into Stage 1* (IX-19). Rows were four fifths of the index; packed, the real session's index fell from 73.7 to 29.6 MiB. §8's packing-ratio rule was never read: the counted share settled it first.
- *Shapes of the first read that only production showed.* The production-shaped bench arm exposed a quadratic page-cache eviction and a first read filling the cache it then threw away (IX-25), and a newest-window answer that walked every occurrence (fixed through §2's lookups, 1.2 s to 1.2 ms). A bench arm built as the service builds the follow is worth having from the first milestone.
- *Two not-ready cases beyond the three planned:* a file that refuses a row read (IX-26), and a reload while a page was materialising. And IX-18's read-again needed a bound (amended): a deterministic index fault would otherwise have read the transcript again on every retry.
- *The review cadence carried the correctness.* Each milestone review found real defects the executor's own tests passed: a reload pinning every earlier core (M1a), uncompared not-ready answers and lost sizes checked against the index's own values (M1b), the measured run's first read being the contended build-time read (M1c), the budget's tests passing under the rejected rule (M2), and the branch panel's unbounded wake backlog and read-again loop.
- *The cross-model panel found what the Claude-only one did not.* After the first panel's seven fixes, the cross-model panel confirmed 22 more, mostly races at the edges of the wake and sleep (a sleep against queued work, a failed wake reported as a hit, a page served after its follow stopped, a reload under a read that passed) and cost the unit suites could not see. Each round of fixes opened a few variants of its own: the confirming review found eight open variants and one regression, and its fixes' review found two regressions. The loop closed by a stopping rule (fix only what the last wave introduced, record further variants), not by a review returning nothing. The remaining variants sit at the wake's edges, which suggests the wake's several syncs want one owner of their order and outcome. That is a design question for Stage 2, which touches the same follower, rather than a further patch.
- *A charge is not a bound.* §5's cache charge was written as a heap bound and is a size measure: decoded structure can retain many times its line. The measured rows stayed far under the cap, and the wording was corrected rather than the representation changed (tracker).

**Left open.**
- U-6's probe, written and approved, waits on devcloud's secret store; nothing rests on it (B-8's full check stays).
- Stage 2 (M4, M5) on its own branch after this lands; M4 starts with acceptance 9's entry decision and U-5.
- Recorded in `docs/tech-debt-tracker.md` (owner "Board 1045") rather than fixed, eleven rows: the cache charge as a size rather than a heap bound; row columns' empty slots after a large rewrite; a seek reporting a lost message as a match; an invalidation queued while waking that skips the listing's preparation; a final absent drain losing to an earlier reload in the wake's kind; one materialise keeping its parses across range reads; a dormant index growing after a budget pass while a read is in flight; a small B-16 resolver undercount on branchy transcripts; the page cache keeping an old entry when a re-put is over the cap; file growth in `service.ts` and `follow.ts`; the opt-in coverage merge reading stale files.
- SSFSKIM/MAWS#1164, a steadier `cool` reading for the A/B/A, whose tolerance cannot resolve the dormant index's 30 MiB.
- SSFSKIM/MAWS#1163, the resolver's duplicate id (S-16), predates this work.

**Gates.** Acceptance 10 at `b52f9bb6e`: class 1a, the hosted class-1 set (54 green, `packaged 4/4` on the tracker's known resizer flake), and the three self-hosted groups green; the `*-live` groups out by the recorded deviation. At the landing head `abcfd73ae`: class 1a, desk-web and unit:darwin green, hosted `e2e:load-counts` red only on the tracker's known `status.out.unchanged` row with its shadow and eviction asserts passing, the measured `e2e:load-diag` green. Acceptance 12's A/B/A at `b52f9bb6e` green with every row "same", standing for the landing head by R10's conditions, which the landing run met (M3's Progress, steps 2 and 4).
