# The hosted store, H2 — a machine syncs and applies: execution (2026-12-03)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H2** (A machine syncs and applies). **Parent pin:** `b9869e024` (master, the merge of #1013, which is H0). **Ticket:** MAWS #1005. The child's section in the composite ("### H2: A machine syncs and applies") is its spec; its design is the composite's sections 3, 4, 5 and 15, with Z1, Z2, Z3 and Z6 under Cross-Child Contracts. This document restates none of it.
>
> **The contracts are H0's as built.** `docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md`, its "Interfaces and Dependencies" and "What H1 and H2 hold to", with the code in `apps/org-protocol/src/store*.ts` and `relay.ts`. Where the composite and H0's document differ, H0's is the truth (the composite is being revised to it): the link is the relay's connection number told in `store-ask`, the nudges are `store-ready` and `store-ask`, a press's key names the press and each line's key is the door's, the presses call is paged, and `too-new` is waited out.
>
> **Written against:** MAWS master at `b9869e024`. Every fact below about what exists was read there and names its file and symbol.
>
> **Advice taken, and from whom.** All of it advice; each decision below is this document's and says why. *The sheet's holder* (who owns `sheet-standing.ts`, the sheet's watch and its door): the floor a hosted press is judged at, `judgedOnce` in place of a second retry rule, the pair a door is given, what `unavailable` and `lost` become, how a receipt is cut and when, and three traps of the watch. *H0's builder and the hub's holder:* through H0's document.

## Purpose

The owner presses Done on the hosted page for a task whose Mac is asleep. Nothing on that Mac can take the press today: a machine acts only on what a device sealed to it in the last minute. After this child every Mac carries the part that makes the hosted store work from its side and that knows nothing of tasks, questions or messages: it keeps the hub's copy of its records current from outside the spine, asks the hub for the owner's presses, proves each one for itself with no gesture, applies it through the kind's door once, and tells the hub what the door answered. H3, H4 and H5 then add a kind each by filling one interface.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit` on the branch's head is green. In its `unit` log the `store-*` suites run a kind made for the test against a double of the hub that holds H0's rules: a file changed on disk while the spine is released is on the hub seconds later and the spine was loaded once, as an event; a press signed by a removed device, one with a broken signature, one from a member who owns nothing, one on a read-only machine, one 31 days old and one for another machine each end with their reason and the door never called; a press handed twice is applied once.

**What it must not be.**

- Not a second judge of a kind's content. A record's body, a press's lines and bound, and a door's answer are carried and never read here (the composite's section 1).
- Not a way around the door. Nothing here writes a record; a kind's door is called from one place, after the check.
- Not a cost on a quiet machine. The spine is loaded for a difference and for nothing else: not for a reconnect, a restart, a retry or a slow pass.
- Not a change to anything in use. With no kind given to it the engine does not exist: the endpoint's `hello`, its frames and its calls are today's, and H2 lands with no kind.

## Progress

- [x] (2026-12-03) This document written against `b9869e024`, with the sheet's holder's advice folded.
- [ ] The document's buildability review (one `doperpowers:adversarial-reviewer` round).
- [ ] M1 — the link and the sync.
- [ ] M2 — the press check.
- [ ] M3 — the road, the answers, and the acceptance.
- [ ] The branch review (doperpowers:review-code, high).
- [ ] The Mac-only groups on the pushed head, run by the dispatching session.
- [ ] The pull request.

## Acceptance

The composite's H2 acceptance, cut into clauses. Each is seen in a named suite, with the kind made for the test (`test/endpoint/store-kind.ts`) and the hub's double (`test/endpoint/store-hub.ts`); "the hub holds" is read from the double.

1. **A change on a quiet machine.** With the spine released and no engine host running, a record written to the test kind's directory is held whole by the hub, its file with it, within the test's bound. The spine's stand-in was asked to load once, with the trigger `event`. With the file watch made deaf, the slow pass alone does the same. *(src/mawsd/store-quiet.test.ts)*
2. **A quiet machine stays quiet.** A second engine started over the same state and an unchanged directory, as a daemon that re-executed after a release is, sends its list on the new link and loads no spine; so does a reconnect; so does a slow pass. *(store-quiet, store-sync)*
3. **A restart, an older link, a lost copy.** After each of these the hub holds exactly what the machine holds: a restart during which a record was removed and another changed; a list of the link before, delayed until after the new link's list, which the hub refuses and the engine does not send again; a hub whose copy was wiped, which asks and is sent everything. A record removed on the machine is gone from the hub; a file is sent only after its record. *(store-sync)*
4. **A record too large, a list too long, a read that failed.** A record over `STORE_RECORD_MAX_BYTES` arrives as a stub with the kind's title and state and no file. A read that throws or answers null, and a read over the list's bounds, send no list, and the copy stands. *(store-sync)*
5. **Nothing to a hub that did not say it keeps a store.** After a welcome that does not list `store`: no `store-ready`, and no request under `/machine/store/`. After one that does: `store-ready`, and no request until a `store-ask` names the link. With no kind given: the `hello` lists what it lists today and neither frame nor call is made. *(store-link)*
6. **Refused before the door, each with its reason.** For each of these the answer sent is the refusal written beside it and the test kind's door and `stage` were never called: a signature over other bytes (`not-proven`, `bad-signature`); a device the head no longer lists (`not-proven`, `not-listed`); a member who is listed and owns neither the machine nor the session (`not-theirs`); a read-only machine (`read-only`); signed 31 days ago (`too-old`); another machine's ref (`not-here`); a kind the machine was not given, and a kind that says it is off (`switched-off`); a kind whose door is older than the press needs (`old-door`); a press out of shape (`malformed`). *(press-check, store-presses)*
7. **Nothing before the org's state is read afresh on the present link.** While the read of the org's state fails or is refused, the presses call is not made, so no press is handed, checked or answered. Once a read begun after the link was named succeeds, the waiting press is applied. After a reconnect the same holds again. A head issued over 30 days ago holds every press back. A device removed by a state adopted between a press's check and its door is not applied: the hand-over step finds the head moved and the press is proved again, and refused. *(store-presses, press-check)*
8. **Once.** A press handed twice is applied once and answered as it first was. One handed again after its own act moved the record's revision is answered as it first was, not `stale`: with the engine's record of answers kept, without the door running; with that record deleted, by the door's own memory of the key. One handed again across a restart of the engine likewise. A second press under an answered key with another fingerprint is neither applied nor answered. *(store-presses)*
9. **The answer.** A receipt is the door's object as the kind returned it, stored once and sent again unchanged until the hub confirms it. A line's verdict is sent only after its press's receipt was confirmed. A part the hub names `gone` is forgotten; one it names in neither list is sent again. A press signed ahead of the machine's clock, a door that says wait, and a sheet whose standing is `unavailable` leave the press handed with nothing sent, and it is tried again. *(store-presses, store-answered)*
10. **A press's bytes.** A file a press names is fetched, its SHA-256 and size checked, and handed to the kind's `stage` before the door runs. A file the hub does not have, or whose bytes are not its name's, ends the press `file-missing` with the door not called. *(store-presses)*
11. **A sheet is judged by the sheet's own step.** A press whose kind names a sheet is judged at `own` on the record's keeper as `sheet-standing.ts` judges it: shown under a pair of before a move, it holds where the member owns the keeper now, and the door is given the pair the verdict named; `lost` is `not-theirs`. `git diff b9869e024 -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' 'test/endpoint/sheet-*' src/services/sheet src/shared/sheet test/sheet` prints nothing, and the whole `unit` suite, the sheet's suites among it, is green. *(press-check; the diff is Concrete Steps')*
12. **One way to a door.** `door(` and `stage(` of a kind are called in one file under `src/endpoint/`, which a source test holds. *(test/endpoint/store-one-door.test.ts)*

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build. The branch is reviewed through doperpowers:review-code at **high** (the composite's Verification names H2's rung), and its brief says what the composite says of H2: the review walks every path by which something reaches a door, not a list of files. The sheet's holder is told what changed in the files it shares.

**Constraints that bind every milestone.**

- **Nothing of MAWS is built, installed or run on the authoring MacBook, tests included.** Every check is a hosted gate: `scripts/ci-gate.sh` from the worktree tests the committed head on GitHub Actions (ci-kit's `ci-gate` refuses this repository). So the red and the green of each test-first cycle are gate runs, and a commit must already hold the whole of what the gate needs. The groups that run only on a Mac are run by the dispatching session on the pushed head (Concrete Steps).
- **No new dependency.** A changed lockfile needs an install, which this machine does not run.
- **The engine knows no kind.** No file of H2 under `src/` names a task, a question or a message, or imports from `src/services/sheet/`, `src/services/task-board/` or a kind's module. The one sheet import is `press-check.ts`'s of `sheet-standing.ts`.
- **The sheet's files and tests are unchanged** (the composite's H2 edge; acceptance 11's diff). `pruneSheetDirectory`, the sheet's notifier, `SheetCount` and `sheet-counted.json` are neither called nor written.
- **The spine is loaded only for a difference.** A kind's `read`, `admit`, `stage`, `door` and `verdict` may load it; `stamp` and `watch` never do. The engine calls `read` only where a kind's stamp is not the one its held list was made under, or the hub wants a record. The reason is in the code: a unit daemon re-executes after every release of the spine (`src/mawsd/spine-seam.ts`, "A unit daemon re-executes after a release"), so an engine that read at every start would load the spine at every start, and the machine would never be quiet.
- **Nothing logs content.** A log line may carry a kind's name, a record's or a press's id or key, a refusal's name and a count; never a body, a line, a receipt, a title or a notice's line. The hub's requests are logged as `hub-http.ts` logs them.
- **Every answer of the hub is held to its guard** (`isStoreListAnswer`, `isStoreRecordsAnswer`, `isStoreBytesAnswer`, `isStorePressesAnswer`, `isStoreAnswersAnswer`, `isStoreRefused`), and every body sent is one its guard takes. An answer out of shape is a failure of the call, retried on its backoff.
- **The mawsd side imports types alone from the endpoint and the protocol package.** The endpoint module, `ws` and `org-protocol` are a chunk an unenrolled daemon never loads (`src/mawsd/endpoint-seam.ts`'s header); a runtime import of either from `src/mawsd/store-*.ts` would put it on every daemon's start path.
- **MAWS is public.** No host name, address, account or path of the owner's in code, fixtures, this document or the pull request. A fixture's hosts end in `.test`; a fixture's key is a word or the lowest UUID, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson).
- **Binding inheritance:** the composite's section 3 (the machine pushes what it holds, the hub asks for what it lacks; a list only from a whole read), section 4 (a press is the act as the door will take it; the bound is judged where the line is applied, so nothing here judges one; the road's order) and section 5 (what a machine checks). **Contracts:** Z1, Z2, Z3 as H0 built them; **Z6, the engine's side, is owned here** and is `StoreKind` under Interfaces.

### M1 — The link and the sync

**What exists at its end.** An endpoint given at least one kind lists `store` in its `hello`, says `store-ready` to a hub that listed it, and from the first `store-ask` keeps the hub's copy of each kind current: lists, records and files, in both forms, from a watch outside the spine. The test kind, the hub's double and the mawsd-side seam exist. Acceptance 1 to 5.

**What it touches.** New under `src/endpoint/store/`: the kind's interface, the store's calls over the hub, the sync, the engine that holds the link's state. Edited: `src/endpoint/hub-link.ts` (the `hello`'s capabilities from an option; `store-ready` up; `store-ask` down, held to `isStoreAsk`, as a hook), `src/endpoint/endpoint.ts` (one option, the engine built and fed the link's welcome, end and nudge, the policy's changes, `stop` and unenrolment), `src/endpoint/index.ts` (the kind's types), `src/endpoint/state/store.ts` and `state/unenroll.ts` (one file, `store-synced.json`), `src/endpoint/enroll.ts` (`syncAndPromote` also answers whether the read succeeded). New under `src/mawsd/`: `store-watch.ts`, `store-seam.ts`; edited: `endpoint-seam.ts` (`EndpointExtras.store`) and `daemon.ts` (the seam, with no kind). New under `test/endpoint/`: `store-hub.ts`, `store-kind.ts` and the suites.

**Interfaces.** Exposes `StoreKind`, `StoreEngine`'s deps, `STORE_TIMING`, the hub's double and the test kind (all under Interfaces). Consumes H0's package.

**Decisions that are this milestone's.**

- **The engine exists only where a kind was given.** `EndpointOptions.store` carries the kinds; with none, no engine is built, the `hello` lists what it lists today and no existing suite sees a difference. This is what lets H2 land ahead of every kind with nothing in use changed, and what keeps the sheet's suites, which read the endpoint's frames, unedited. *Lost:* an engine that always says `store-ready` and answers every press `switched-off`: it would tell the hub a machine syncs when it sends nothing.
- **The switch is no new setting.** A kind's `status.on` rides its list, and the engine sends an off kind's list empty whatever its read held (H0 refuses a list that says off and names a record); a press for a kind that is off is `switched-off` by its `admit`, and one for a kind the machine was not given by the check. A machine-wide switch was weighed and not built: the read-only setting already stops every press, and a machine with no kind has no engine.
- **The link's states and what each event does** are the table under Interfaces. Every call captures the link's epoch when it starts and its result is dropped when the epoch has moved; nothing is sent again under a link that ended.
- **A pass, for one kind, one at a time.** (1) `stamp()`. Where it equals the stamp the held list was made under, the held list is the candidate and nothing is read; otherwise `read()`, and a read that fails gives no list. (2) Where the pass was not forced and the candidate is the list this link already took whole, stop. (3) Send the list under the link's next number. (4) Where the answer wants records and the candidate came from what was held, `read()` now; where that read's list is not the candidate, start again from (3) with it. (5) Send the wanted records in the kind's own order, in batches within `STORE_RECORDS_MAX` and `storeCallFits`. (6) Send each file a taken record lacks, in record order, one at a time, yielding to a waiting pass between files, since a list must not wait behind a video. (7) Where everything wanted was taken and every file sent, the list with its stamp becomes the held list, in memory and in `store-synced.json`. A pass is forced by a newly named link and by a `store-ask` with `lists`; it is asked for by the kind's `watch`, by the slow pass every `STORE_TIMING.pollMs`, by a change of the read-only setting, and by its own retry.
- **What is held across a restart** is each kind's last whole list with the stamp it was made under (`store-synced.json`, in the endpoint's state directory, kept by `EndpointState` as `sheet-counted.json` is: one that does not hold its shape is nothing held, never a refusal; moved aside at unenrolment). Losing it costs one read. It is what lets a restarted daemon send its list on the new link without a read (the constraint above); the composite's "it keeps nothing across a restart that it could lose" holds, since nothing depends on it. A pass that could not finish keeps its read in memory for its retries while the stamp stands, and drops it when the link ends.
- **The stamp is the kind's whole statement that a read might differ.** The slow pass compares stamps and reads nothing. What changes with no write (the composite's example, an asking session that stopped) is the kind's to put in its stamp or to tell through `watch`; a stamp of null means the kind cannot tell, and the pass reads. This narrows the composite's "a slow pass every few minutes for what changes with no write", for the constraint's reason; it is listed for the composite's writer.
- **A stub is made here.** Where `recordFits` is false the record sent is its envelope with `bytes` emptied and the body `{ stub: 'too-large', title, state }` from the kind's `stub`. A read whose records pass `STORE_LIST_MAX_ENTRIES`, whose streams pass `STORE_LIST_MAX_STREAMS` or whose status passes its bounds sends no list (H0: never part of one), logged once a stamp.
- **A streams kind** is listed and reconciled as H0's "A stream is a writer in a project" says: the entry's range, count and `streamDigest`; for each want, what lies above `after` where the machine counts `held` records up to it, else the whole stream.
- **`readOnly` in a list's status is the engine's**, from the endpoint's policy; `on`, `set` and `private` are the kind's.
- **What the hub's refusals do.** `stale-link`: the pass ends and nothing more is called until a `store-ask` names a link. `stale-list`, `list-reused`, and a record answered `not-listed` or `other-digest`: the pass starts again from a new number, at most `STORE_TIMING.repass` times before it falls to the backoff. `bad-shape` and `too-large` on a list or a records call: logged once, and the kind waits for its stamp to move or the link to change, since the same body would be refused again. On a file: `not-wanted` is passed over; `hash-mismatch`, `too-large` and a file the kind cannot open leave that record not whole, are logged once a file, and do not hold the pass's completion (the same file would fail at every retry, and each retry of an unfinished pass would otherwise cost a read). Anything else (a timeout, a 5xx, a 401, an answer out of shape) is retried from `STORE_TIMING.retry`.
- **A file is streamed, never held whole.** `hubRequest` reads a JSON answer whole under a 30-second deadline; a 64 MiB file needs neither. The store's calls add a PUT that streams from the kind's path and a GET that streams to disk (M3 uses it), each under a stall bound (`STORE_TIMING.stallMs` with no byte moved) in place of a total deadline, through the same `HubDeps.fetch` and the machine's credential.
- **The watch outside the spine** is `src/mawsd/store-watch.ts`: a helper a kind builds its `watch` from, which follows directories with `watchTree` under the kind's own prune, debounces, and looks again for a root that is not there yet. It keeps nothing on disk and decides nothing; the engine's slow pass is the fallback for a lost file event (the sheet's holder's third trap). `src/mawsd/store-seam.ts` makes `EndpointExtras.store` from the daemon's kinds, and gives a kind `spine.ensure('event')` for its reads, which wakes no engine host.
- **The org's state, read afresh.** `syncAndPromote` swallows a failed read today, so nothing can tell a fresh state from a stale one. It gains `read: boolean`: the hub answered and nothing it served was refused. The engine's dep `readOrg()` is a read begun after the call (`Endpoint`'s `#syncAfter`) answering that flag. M1 builds the dep and the link's `fresh` state; M3 is its consumer.
- **The hub's double is held to H0, not to this engine.** `test/endpoint/store-hub.ts` checks every body with H0's guards, keeps H0's fences (the link against the present one and the highest taken; a list's number; `list-reused`; records against the latest list; bytes against what held records lack), and answers H0's refusals. Its own suite replays `STORE_TRANSCRIPTS` and `pressTranscripts` against it step by step. A step the double cannot be brought to answer as written is reported, not skipped: it is a disagreement between two readings of H0, which H1 must hear.
- **Pitfalls seen in the code.** `HubLink` sends a fixed capability list in `#connect` and ignores a frame kind it does not know with one log line; `Endpoint`'s `welcome` hook calls `syncNow()`, which returns a read already in flight, begun perhaps before the welcome. `test/endpoint/hub-link.test.ts` is in `TIMING_NODE_TESTS` (`vitest.config.ts`); a new suite that waits on real timers belongs there too, and one that injects its clock does not. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module (`src/mawsd/sheet-quiet.test.ts` is one); `store-quiet.test.ts` joins that list.

**What it does not touch.** The presses and answers calls beyond their place in the double; `press-check.ts`; any kind; `apps/`; the sheet's files; `src/shared/ipc/wire.ts`.

**What it proves.** Acceptance 1 to 5. Beyond them its tests pin: a pass asked for during a pass runs once more after it and not twice; a change during a file's upload sends the next list before the next file; a streams kind with a hole below `after` ends with the two digests equal; a result arriving after its link ended changes nothing; `store-synced.json` out of shape is nothing held.

### M2 — The press check

**What exists at its end.** `src/endpoint/press-check.ts`, the module that decides whether a handed press may reach a door, with its suite. Nothing calls it yet. Acceptance 6's refusals as verdicts, 7's last sentence and 11.

**What it touches.** New: `src/endpoint/press-check.ts`, `test/endpoint/press-check.test.ts`. Read, not edited: `sheet-standing.ts`, `authorize.ts`, `grants.ts`, `policy.ts`, `org-sync.ts`.

**Interfaces.** Exposes `judgePress` and its types (under Interfaces). Consumes `PressTarget` and `KindAdmit` from M1, `checkPress` from H0, `Authorizer.ranks`, `prepareSheetStanding` and `judgedOnce`.

**Decisions that are this milestone's.**

- **One module, beside `authorize.ts`, and it alone judges** (the composite's H2 edge). A kind names what a press is aimed at (`PressTarget`); it never says whether the member may. So a kind added later cannot forget the check or write a looser one.
- **The order**, the first that fails answering: the link is named and the org's state was read afresh on it, and the head is not too old (`EndpointOrg.actionsRefusal`), else *wait*; `checkPress` with the head, the machine's ref, the present link's `sites` and the clock (its refusal and detail as they are; `too-new` is *wait*); the kind, else `switched-off`; the kind's `admit` (its refusal, or *wait*); the read-only setting, else `read-only`; the standing, else `not-theirs` or *wait*. H0 names the check's parts as `checkPress`, standing, read-only and the switch; the kind is asked before the standing here because only the kind can say what the press is aimed at, and all of it comes before the key, which is what H0's order is for.
- **The proof holds only against the head it was checked on.** The judgment that holds answers a synchronous step, called in the step that hands the press to `stage` and again in the step that hands it to the door. The step answers *holds* only where the link's epoch is the one judged under, the state is still fresh, and the head and the certificates are the very objects `checkPress` and the ranks were read against; otherwise it answers *moved*, and the caller judges the press again from the top. The trap this closes: `judgedOnce` prepares the standing again when ranks moved, and ranks move when a new head is adopted; a new head can drop the device, and a standing prepared again says nothing of the device. Re-reading the ranks is not re-proving the press.
- **Standing on the machine** is `SessionRanks.ownsMachine()` of `Authorizer.ranks(member, now)`: an owner as the head and its certificates give them, read where every other decision reads them, and void once `current()` is false.
- **Standing on a sheet is the sheet's own step** (the sheet's holder's advice, taken whole): `prepareSheetStanding(member, …)`, then through `judgedOnce` the step `standing(session, 'own', shown)`. The floor is `'own'` for every signer, a native device's press as well: `classFloor` is the sealed channel's rule and would give the app `converse`. `shown` is the pair the press's bound named, passed as `answered`, so the newer of it and the record's is judged. `holds` carries the pair the verdict named, which is what the door is given: the shown pair would be refused as moved by every door after a move. `lost` is `not-theirs` (it is also a session the index no longer places). `unavailable`, with `unread` or without, a second `moved`, and `SheetUnavailable` are *wait*; a record that stays unreadable keeps its press handed until the hub expires it, logged once a record. The session is never the empty string (`NO_SESSION` answers `lost` before any session is read): a target naming one is `malformed`.
- **`detail`** is `checkPress`'s code where it gave one, and otherwise a word of at most 64 characters from this module's own list; never a session, a member or text from a press.
- **What a kind is handed after the check**, for its door: the pair judged and the prepared step (`DoorContext.kept`, `.standing`), so a sheet's receipt can be cut with `outcomeAsSeen(step, receipt, 'own')` by the kind before the engine stores it.

**What it does not touch.** The presses call, the answered record, any door. `authorize.ts`, `sheet-standing.ts` and `actions.ts` are not edited.

**What it proves.** Acceptance 6 (each refusal as the verdict of `judgePress`, over `StoreSigner`'s org), 7's last sentence and 11. Beyond them: a certified press is taken only where `sites` names its passkey's relying party, and with `sites` empty only a native device's press holds; a member who holds a grant on the machine and is no owner is `not-theirs`; a head adopted between the judgment and the step makes the step answer *moved* whether or not it changed anything of the press; the read-only setting turned on between the two is `read-only` at the second judgment.

### M3 — The road, the answers, and the acceptance

**What exists at its end.** The engine asks for presses, takes each along the road of the composite's section 4 as H0 fixed its order, and answers; the record of what was answered is kept and confirmed. Acceptance 6 to 10 end to end and 12; then the whole acceptance, run as written.

**What it touches.** New under `src/endpoint/store/`: the road and the record of answers; the engine gains the sweep. Edited: `src/endpoint/endpoint.ts` (the check's context), `state/store.ts` and `state/unenroll.ts` (`store-answered.json`). New suites under `test/endpoint/`; `test/endpoint/store-kind.ts` gains its door.

**Interfaces.** Consumes M1's engine, calls and double, and M2's `judgePress`. Exposes nothing new to a kind: `StoreKind` was whole in M1.

**Decisions that are this milestone's.**

- **No press is asked for until one could be applied.** The presses call makes a waiting press handed, and a handed press cannot be cancelled (the composite's section 4). So a sweep starts only where the link is named, the state is fresh on it and the head is not too old. A read-only machine does sweep: read-only is the owner's setting and a refusal that ends the press.
- **A sweep** is H0's: from `after: null`, page by page, each press in the order handed, one at a time; a `store-ask` with `presses`, the state becoming fresh, and the sweep's own retry each ask for one, and one asked for during a sweep runs after it. A sweep that left a press waiting is tried again from `STORE_TIMING.pressRetry`; a wait whose reason is *moved* is judged again at once, once.
- **The road for one press**, in H0's order: (1) `judgePress`; a refusal is the answer. (2) The key: where the record of answers holds this key with this fingerprint, the answer is what was first answered, which is sent again if the hub has not confirmed it, and nothing more is done; with another fingerprint the press is neither applied nor answered, logged once. (3) New: each file the press names is fetched to a private scratch directory under the endpoint's state directory, its SHA-256 and size checked, removed when the attempt ends; then the step, and `stage`; then the step again and, in that same synchronous step, `door`. (4) The door's answer is written to the record of answers before it is sent.
- **Running the door is the lookup at the door.** The composite's step 2 looks "in its own record … and then at the door". Both doors that exist answer a known key before they read the record (the board's by its design; the sheet's step by its holder's answer), and Z6 asks the same of every door, so a press whose key the engine's record lost is found by running the door, and no second lookup is built. The cost is that such a press's files are fetched again.
- **A key's first answer is the only one.** The record of answers takes a refusal or a receipt for a key once and never another. So a press answered and then handed again while the machine is read-only, or after its member lost the machine, is sent what it was first sent: the judgment refuses it now, and the refusal is dropped where an answer is held.
- **The receipt is stored as the kind returned it** and sent unchanged at every resend (Z3: an answer never changes). A kind that must cut a session's name does it once, in `door`, with the step it was handed.
- **Verdicts.** A receipt may name the lines whose verdict follows (`DoorAnswer.verdicts`). Each is read with the kind's `verdict` after a pass of that kind that found its stamp moved, and at a sweep's end; it is sent only once its press's receipt was confirmed; `'never'` ends the wait for that line.
- **Confirmation.** Parts not yet confirmed are sent in batches within `STORE_RECORDS_MAX` and a call, after each page of a sweep and from `STORE_TIMING.answerRetry` while any remain. `confirmed`: the part's body is dropped and its key, fingerprint and time kept `STORE_TIMING.keepMs` more (a week). `gone`: forgotten at once. Named in neither: sent again. An entry is dropped `STORE_PRESS_MAX_AGE_MS` and a week after its press was signed whatever the hub said, so the file is bounded with the hub away.
- **What ends a press and what waits** is H0's Z3 and nothing is added: a refusal is sent only for what will not come right. A fetch that failed for the network, a door or a `stage` that says wait, `too-new`, *moved* twice and every *wait* of the check send nothing. A fetch answered `not-found`, bytes that are not their name's and a file over `STORE_FILE_MAX_BYTES` are `file-missing`.
- **The door is not run once its link ended.** The step's epoch check gives this; it costs a retry on the next link and keeps "on the present link" exact.
- **One way to a door** (acceptance 12): a source test in the pattern of `test/one-predicate.test.ts` reads `src/endpoint/` and fails on a second file that calls a kind's `door` or `stage`.

**What it does not touch.** `press-check.ts` beyond what its review left open; any kind; the hub; the sheet's files. No record is read: the bound is the door's to judge.

**What it proves.** Acceptance 6 to 10 and 12, then the Acceptance section as written (Concrete Steps). Beyond them: a first page of presses whose door says wait does not keep a later page from being reached; a crash between the door and the record of answers (the record's write made to fail once) ends with the press applied once and answered; `store-answered.json` out of shape is nothing held; a verdict whose receipt the hub named `gone` is never sent.

## Concrete Steps

All from the worktree, `.claude/worktrees/hosted-store-h2`, on branch `hosted-store-h2`. `scripts/ci-gate.sh` tests the committed head and pushes a `ci/` ref itself.

    scripts/ci-gate.sh . --gates unit --affected          # while iterating: the suites the change can reach (never landing evidence)
    scripts/ci-gate.sh . --gates static,unit              # each milestone's end, and the head before review and before the pull request

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job, and its transcript is kept under the directory the script prints.

Acceptance 11's diff:

    git diff b9869e024 -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' 'test/endpoint/sheet-*' src/services/sheet src/shared/sheet test/sheet   # prints nothing

The groups that run only on a Mac. The branch edits `hub-link.ts`, `endpoint.ts`, `endpoint-seam.ts` and `daemon.ts`, which a real `mawsd` with an enrolled endpoint runs. Once the head is pushed, the plan's author sends the dispatching session the head and these names, and it runs them on its Mac: `unit:darwin`, `e2e:lane-a`, `e2e:remote`, `e2e:machines`, `e2e:supervisor-daemon`. They are expected green with no edit to a spec, since with no kind the engine does not exist.

## Interfaces and Dependencies

Types from `org-protocol` keep their names. Every type here is exported from the file named, and the kind's types from `src/endpoint/index.ts` as well, as types.

### Z6 — a kind, the engine's side (`src/endpoint/store/kind.ts`)

```ts
export type KindStatus = { on: boolean; set: number | null; private: StorePrivate[] };
export type KindRead =
  | { form: 'whole'; status: KindStatus; records: StoreRecord[] }
  | { form: 'streams'; status: KindStatus; streams: Array<{ project: string; writer: string; whose: StoreWhose; records: StoreRecord[] }> };

/** What a press is aimed at. The kind names it; press-check.ts alone judges it. */
export type PressTarget =
  | { of: 'machine' }                                             // an owner of the machine
  | { of: 'sheet'; session: string; shown: SheetKept | null };    // an owner of the record's keeper, by sheet-standing.ts
export type KindAdmit =
  | { ok: true; target: PressTarget }
  | { ok: false; refusal: 'malformed' | 'switched-off' | 'old-door'; detail?: string }
  | { ok: false; wait: string };

export type DoorContext = {
  recorded: string;                          // the hub's clock at the press: the pressed time a door is given
  files: ReadonlyMap<Hex64, string>;         // each file the press names, fetched and checked, by its path
  kept?: SheetKept;                          // a sheet target's: the pair the verdict named, which the door is given
  standing?: SheetStanding;                  // a sheet target's: the step prepared for the member, for the receipt's cut
};
export type DoorAnswer =
  | { is: 'receipt'; receipt: Record<string, unknown>; verdicts?: string[] }   // verdicts: line keys whose verdict follows
  | { is: 'refusal'; refusal: PressRefusal; detail?: string }
  | { is: 'wait'; why: string };

export type StoreKind = {
  readonly name: string;                     // isStoreKind
  readonly form: 'whole' | 'streams';
  /** A mark of everything a read could show differently, made without the spine and without reading a record; null: cannot tell now. */
  stamp(): Promise<string | null>;
  /** Tells of a possible change, from outside the spine; returns its stop. A lost call costs at most the slow pass. */
  watch(changed: () => void): () => void;
  /** One whole read at one moment of the source, in the order records should reach the hub; null or a throw: no list. */
  read(): Promise<KindRead | null>;
  /** The title and the state a record too large for the hub is shown by. */
  stub(record: StoreRecord): { title: string; state: string };
  /** The path of one of the kind's files, to be streamed to the hub; null: not held. */
  open(sha256: Hex64): Promise<string | null>;
  /** The kind's own reading of a press already proved: its shape, its switch, its door's version, and what it is aimed at. */
  admit(press: Press): Promise<KindAdmit>;
  /** Puts a press's files where the door expects them; absent, the kind takes no file and a press naming one is malformed. */
  stage?(press: Press, files: ReadonlyMap<Hex64, string>): Promise<{ ok: true } | { ok: false; refusal: 'malformed' | 'file-missing'; detail?: string } | { ok: false; wait: string }>;
  /** Runs the door. */
  door(press: Press, ctx: DoorContext): Promise<DoorAnswer>;
  /** A line's verdict from the record, by its key; null: not yet; 'never': it will not come. Absent where no receipt names one. */
  verdict?(press: { key: string; record: string | null }, line: string): Promise<Record<string, unknown> | null | 'never'>;
};
```

What a kind must hold to, which the engine relies on and cannot check:

- **Its door applies a key once and answers its first verdict again**, before it reads the record, for longer than a press can arrive (30 days). The engine's own record of answers can be lost; the door's cannot.
- **`read` is whole or nothing**, at one moment of the source; **`stamp` moves whenever a read would differ**, private counts and what a read computes among it; `stamp` and `watch` load no spine.
- **The envelope is the kind's**: `whose` with the owners as the machine reads them, `lapses`, `bytes`, and a `notice` whose id is the same every time the record is sent for the same cause. The engine keeps nothing to know a first sync by (H0: the hub's baseline).
- **A private record is not in a read**; it is counted in `status.private`.
- **A receipt is the door's printed object** and is returned already cut to what the pressing member may be sent; **`wait`** is for whatever may still come right, a busy or timed-out door and a sheet's exit 6 among it (the sheet's holder's ruling: with the verdict's pair given to the door, exit 6 is a race with a keeper's move and the next judgment takes the new pair).
- **`admit` reads nothing the press did not sign** beyond the kind's own switch and door version, and names a sheet's `shown` from the press's bound.
- A third target, a session at a rank (H5's reply: one who may converse), is an addition to `PressTarget` and to `press-check.ts` together, reviewed as this module was.

### The engine (`src/endpoint/store/`)

```ts
export type StoreEngineDeps = {
  kinds: readonly StoreKind[];
  target(): { hub: string; credentials: Credentials; ref: string } | null;   // the enrollment's, as HubLink's
  http: HubDeps;
  send(frame: StoreReadyFrame): boolean;                                      // HubLink.send
  readOrg(): Promise<boolean>;            // a read begun after the call; true: the hub answered and nothing served was refused
  readOnly(): boolean;                    // the policy's
  check: PressCheckContext;               // from M3 on
  synced: { read(): StoreSyncedFile | null; write(next: StoreSyncedFile): void };
  answered: { read(): StoreAnsweredFile | null; write(next: StoreAnsweredFile): void };   // from M3 on
  scratch(): string;                      // from M3 on: a private directory for a press's fetched files (EndpointState.subdirectory)
  hold(reason: string): () => void;       // EndpointServices.hold, while a pass or a sweep runs
  now(): number;
  log(line: string): void;
  timing?: Partial<StoreTiming>;
};
export class StoreEngine {
  constructor(deps: StoreEngineDeps);
  start(): void;                                             // the kinds' watches and the slow pass
  welcomed(capabilities: readonly string[]): void;
  asked(frame: StoreAskFrame): void;
  ended(): void;
  policyChanged(): void;
  stop(): Promise<void>;
}
export const STORE_TIMING: StoreTiming;
```

`STORE_TIMING`, each a suite's seam: `pollMs` 60,000 (the slow pass, the sheet watch's own); `retry` from 5 s doubling to 10 min, with jitter (a pass); `repass` 3; `orgRetry` from 2 s doubling to 60 s (the read of the org's state while the link is named and not fresh); `pressRetry` from 15 s doubling to 10 min (a sweep that left a press waiting); `answerRetry` the same (parts not confirmed); `keepMs` 7 days; `stallMs` 30,000 (a file's transfer with no byte moved).

The link, for the whole engine:

| state | event | what is done | next |
|---|---|---|---|
| off | a welcome that lists `store` | `store-ready` is sent | ready |
| off | a welcome that does not | nothing | off |
| ready | `store-ask` | the link and `sites` are taken; every kind's pass is forced; `readOrg` begins, retried from `orgRetry` | named, not fresh |
| named | `store-ask`, the same link | `sites` taken; `lists`: every kind's pass forced; `presses`: a sweep asked for | as it was |
| named | `store-ask`, another link | as an end, then as `ready`'s `store-ask` | named, not fresh |
| named, not fresh | `readOrg` answered true | a sweep is asked for | named, fresh |
| any | the link ended | the epoch rises; link, `sites` and fresh are cleared; list numbers start again; reads kept for a retry are dropped | off |
| any | `stop` | as an end; the watches, the slow pass and every retry are stopped | stopped |

No call is made in `off` or `ready`. Lists, records and files go in `named`, fresh or not: they are the machine's own records and prove nothing of a member. The presses call and every door wait for `fresh`.

`store-synced.json`: `{ v: 1, kinds: { [kind]: { stamp: string, list: <the list's body less v, link and list> } } }`. `store-answered.json`: `{ v: 1, presses: { [key]: { fingerprint, kind, record, signed, first: { part: 'refusal' | 'receipt', at, body: <the part, or null once confirmed>, confirmed: <time> | null }, lines: { [line]: { at, body, confirmed } | null } } } }`. Both are strict shapes kept by `EndpointState`; their exact fields are the executor's, their contents as said.

### The press check (`src/endpoint/press-check.ts`)

```ts
export type PressCheckContext = {
  ref(): string | null;
  org(): { head: SignedOrgState; certificates: Certificates; tooOld: boolean } | null;
  link(): { epoch: number; fresh: boolean; sites: readonly string[] } | null;   // null: no link is named
  readOnly(): boolean;
  ranks(member: string): Promise<SessionRanks>;                                  // Authorizer.ranks at the clock
  sheet: SheetStandingContext;                                                   // dispatch, bindings, records, ranks
  kind(name: string): StoreKind | null;
  now(): number;
  log(line: string): void;
};
export type PressHeld = { is: 'holds'; kept?: SheetKept; standing?: SheetStanding } | { is: 'moved' } | { is: 'refused'; refusal: PressRefusal; detail?: string } | { is: 'wait'; why: string };
export type PressJudged =
  | { ok: true; press: Press; kind: StoreKind; step(): PressHeld | Promise<() => PressHeld> }
  | { ok: false; refusal: PressRefusal; detail?: string }
  | { ok: false; wait: string };
export function judgePress(handed: HandedPress, ctx: PressCheckContext): Promise<PressJudged>;
```

`step` follows `sheet-standing.ts`'s rule for a hand-over: called in the step of the hand-over, it answers what holds now, or a promise of the next step where the standing had to be prepared once more (`judgedOnce`'s own shape). `moved` is the head, the certificates, the link's epoch or its freshness no longer those judged under.

### Test support

- `test/endpoint/store-hub.ts`: the hub's double, an object that answers the six calls of `STORE_PATHS` through an injected `fetch` and plays the relay's side of the two frames. Seams: wipe a machine's copy; record a press as a member would (`StoredPress`); delay, drop or fail a call; lose an answer after taking it; read what it holds (records whole or not, files, each press's fate as `PressFate`).
- `test/endpoint/store-kind.ts`: the kind made for the test, over a scratch directory. A record is a JSON file with a revision, owners and files; its stamp is the directory's names, sizes and modification times; its door applies an act once by its line's key, kept in a file of its own, moves the record's revision and answers `{ verdict: 'applied' | 'stale', … }`; options make it a streams kind, a sheet-aimed kind, one whose door says wait or whose verdicts come later, and one whose spine stand-in counts its loads and their trigger.
- `org-protocol/test-support`'s `StoreSigner` signs every press of the suites; `org-protocol/vectors`' `STORE_TRANSCRIPTS` and `pressTranscripts` are what the double is held to.

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. H0's document lists sixteen more; they stand as it wrote them.

1. **Section 3, "a slow pass every few minutes for what changes with no write, such as an asking session stopping"** (advisory; overturned here). *Proposed:* "a slow pass every minute that compares each kind's stamp and reads nothing; what changes with no write is the kind's to put in its stamp or to tell through its watch, since a read loads the spine and a daemon re-executes after each release."
2. **Section 3, "it keeps nothing across a restart that it could lose".** *Proposed:* add "It keeps each kind's last whole list with its stamp, which a restart sends on the new link with no read; losing it costs a read."
3. **Section 4, the road's step 2, "and then at the door, which knows every key it has applied".** *Proposed:* "and, where its own record does not hold the key, by running the door, which answers a known key before it reads the record (Z6 asks this of every door)."
4. **Section 4, "The answer", a sheet's "that the record moved" as a receipt.** *Proposed* (the sheet's holder's ruling of 2026-12-03, relayed): the machine gives the door the pair its own judgment named, so a door's "moved" is a race with a keeper's move and is no answer: the press stays handed and is judged again. "Fell back" stays an answer.
5. **Section 5, rule 3, "It is read when the press arrives and again as the line is handed to the door".** *Proposed:* add "and the whole of rules 1 to 4 is void where the org's state moved between the two: the press is proved again, since a standing read again says nothing of the device."
6. **H2's acceptance, "a change on disk reaches the hub with the spine released".** *Proposed:* add "and a restart, a reconnect and a slow pass with nothing changed load no spine."
7. **Z6, "what a kind's door must do".** *Proposed:* add the engine's side as built: the eight functions of `StoreKind`, that a kind names a press's target and never judges it, and that a stamp must move whenever a read would differ.
8. **Verification, and H3's acceptance.** The engine is proved against a double of the hub held to H0's transcripts, and H1 against a scripted machine. Nothing in H1 or H2 runs the two together. *Proposed:* H3's acceptance opens with the engine against the hub's local runner (`test/endpoint/local-hub.ts`), a `.local.test.ts` with the test kind, before the board's kind is added to it.

## Outcomes & Retrospective

Pending: written at the finish, after the branch review.
