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
- [x] (2026-12-03) The document's buildability review (`doperpowers:adversarial-reviewer`, two rounds; the second read only what the first changed and returned five more, all taken: a want is read for unless only holes stand and the hub did not ask; the step's clock; `known` cut as a door is; `caughtUp` on the forward read and by hash; a confirmed answer sent again to a press handed again). The first round: twelve findings, all taken, each in the section it bears on (a sheet judged on the machine's own record of its keeper, never on the pair a press names; a full judgment before each of `stage` and `door`; the org's state caught up, not merely answered; the kept files bound to their enrollment; a lookup at the door before a press's files; a stream listed again until the hub wants nothing; the list last sent on a link, not the last finished; an answer of the hub held to its call; the record of answers as a journal; a stamp taken on a read that changed nothing; a file that could not be sent kept as a hole; a press out of shape in the record of answers).
- [ ] M1 — the link and the sync.
- [ ] M2 — the press check.
- [ ] M3 — the road, the answers, and the acceptance.
- [ ] The branch review (doperpowers:review-code, high).
- [ ] The Mac-only groups on the pushed head, run by the dispatching session.
- [ ] The pull request.

## Acceptance

The composite's H2 acceptance, cut into clauses. Each is seen in a named suite, with the kind made for the test (`test/endpoint/store-kind.ts`) and the hub's double (`test/endpoint/store-hub.ts`); "the hub holds" is read from the double.

1. **A change on a quiet machine.** With the spine released and no engine host running, a record written to the test kind's directory is held whole by the hub, its file with it, within the test's bound. The spine's stand-in was asked to load once, with the trigger `event`. With the file watch made deaf, the slow pass alone does the same. *(src/mawsd/store-quiet.test.ts)*
2. **A quiet machine stays quiet.** A second engine started over the same state and an unchanged directory, as a daemon that re-executed after a release is, sends its list on the new link and loads no spine; so does a reconnect; so does a slow pass. A file touched with nothing of its record changed costs one read and no second one at the next slow pass or the next start. A read or an upload that keeps failing is not tried again at once by a restarted engine: its backoff is kept. *(store-quiet, store-sync)*
3. **A restart, an older link, a lost copy.** After each of these the hub holds exactly what the machine holds: a restart during which a record was removed and another changed; a list of the link before, delayed until after the new link's list, which the hub refuses and the engine does not send again; a hub whose copy was wiped, which asks and is sent everything, a record with a standing hole among it; a list sent and not finished (its answer lost, or its files cut short) after which the source returned to what the list before it said; a stream of which the hub holds as many records as the machine up to its highest and not the same ones. A record removed on the machine is gone from the hub; a file is sent only after its record. *(store-sync)*
4. **A record too large, a list too long, a read that failed, a file that cannot be sent.** A record over `STORE_RECORD_MAX_BYTES` arrives as a stub with the kind's title and state and no file. A read that throws or answers null, and a read over the list's bounds, send no list, and the copy stands. A file the kind could not open once is sent when it can, on the same link and stamp, with no read. An answer of the hub that names a record, a file or a part the call did not send is a failed call: in particular a `lacks` naming a hash the sent record does not name opens no file. *(store-sync)*
5. **Nothing to a hub that did not say it keeps a store.** After a welcome that does not list `store`: no `store-ready`, and no request under `/machine/store/`. After one that does: `store-ready`, and no request until a `store-ask` names the link. With no kind given: the `hello` lists what it lists today and neither frame nor call is made. *(store-link)*
6. **Refused before the door, each with its reason.** For each of these the answer sent is the refusal written beside it and the test kind's door and `stage` were never called: a signature over other bytes (`not-proven`, `bad-signature`); a device the head no longer lists (`not-proven`, `not-listed`); a member who is listed and owns neither the machine nor the session (`not-theirs`); a read-only machine (`read-only`); signed 31 days ago (`too-old`); another machine's ref (`not-here`); a kind the machine was not given, and a kind that says it is off (`switched-off`); a kind whose door is older than the press needs (`old-door`); a press out of shape (`malformed`). *(press-check, store-presses)*
7. **Nothing before the org's state is read afresh on the present link.** While the read of the org's state fails, is refused, is out of shape or stops short of the head the hub served (a page budget of one, with the removal on a later page), the presses call is not made, so no press is handed, checked or answered. Once a read begun after the link was named has caught up, the waiting press is applied. After a reconnect the same holds again. A head issued over 30 days ago holds every press back. Each of these, arriving while a press's files are fetched and again while `stage` runs, keeps the press from the door: a state adopted that removes the device (the press is proved again, and refused), the read-only setting turned on, the kind switched off, the link ended, the press passing 30 days. *(store-presses, press-check)*
8. **Once.** A press handed twice is applied once and answered as it first was, also when its answer had been confirmed before the second handing. One handed again after its own act moved the record's revision is answered as it first was, not `stale`: with the engine's record of answers kept, without the door running; with that record deleted, by the door's own memory of the key. One handed again across a restart of the engine likewise. A press with a file, applied by the door and not recorded (the record's write made to fail once), then handed again with its file gone from the hub, is answered with the door's first receipt, not `file-missing`, and `stage` is not called again; where that receipt names a session the pressing member may not see, the name is cut from what is sent. A second press under an answered key with another fingerprint is neither applied nor answered. *(store-presses)*
9. **The answer.** A receipt is the door's object as the kind returned it, stored once and sent again unchanged until the hub confirms it, and kept a week more. A line's verdict is sent only after its press's receipt was confirmed. A part the hub names `gone` is forgotten; one it names in neither list is sent again. A press signed ahead of the machine's clock, a door that says wait, and a sheet whose standing is `unavailable` leave the press handed with nothing sent, and it is tried again. A handed press that holds only a key is refused `malformed` by itself, its refusal is kept and sent again across a restart, and the press beside it on the page is applied. After the machine is enrolled anew under another org with a receipt unconfirmed and the kind's stamp unchanged, nothing of the earlier enrollment's is sent. *(store-presses, store-answered)*
10. **A press's bytes.** A file a press names is fetched, its SHA-256 and size checked, and handed to the kind's `stage` before the door runs. A file the hub does not have, or whose bytes are not its name's, ends the press `file-missing` with the door not called. *(store-presses)*
11. **A sheet is judged by the sheet's own step, on the machine's own record.** A press whose kind names a sheet is judged at `own` on the record's keeper as `sheet-standing.ts` judges it: pressed before a move, it holds where the member owns the keeper now, and the door is given the pair the verdict named; `lost` is `not-theirs`. A press whose bound claims a keeper and a higher generation than the machine's record holds, signed by a member who owns the claimed session and not the record's keeper, is `not-theirs`, with `stage` and the door never called. `git diff b9869e024 -- 'src/endpoint/sheet-*' 'src/mawsd/sheet-*' 'test/endpoint/sheet-*' src/services/sheet src/shared/sheet test/sheet` prints nothing, and the whole `unit` suite, the sheet's suites among it, is green. *(press-check; the diff is Concrete Steps')*
12. **One way to a door.** `door(`, `stage(` and `known(` of a kind are called in one file under `src/endpoint/`, which a source test holds. *(test/endpoint/store-one-door.test.ts)*

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build. The branch is reviewed through doperpowers:review-code at **high** (the composite's Verification names H2's rung), and its brief says what the composite says of H2: the review walks every path by which something reaches a door, not a list of files. The sheet's holder is told what changed in the files it shares.

**Constraints that bind every milestone.**

- **Nothing of MAWS is built, installed or run on the authoring MacBook, tests included.** Every check is a hosted gate: `scripts/ci-gate.sh` from the worktree tests the committed head on GitHub Actions (ci-kit's `ci-gate` refuses this repository). So the red and the green of each test-first cycle are gate runs, and a commit must already hold the whole of what the gate needs. The groups that run only on a Mac are run by the dispatching session on the pushed head (Concrete Steps).
- **No new dependency.** A changed lockfile needs an install, which this machine does not run.
- **The engine knows no kind.** No file of H2 under `src/` names a task, a question or a message, or imports from `src/services/sheet/`, `src/services/task-board/` or a kind's module. The one sheet import that runs is `press-check.ts`'s of `sheet-standing.ts`; `store/kind.ts` imports `SheetKept` and `SheetStanding` from it as types alone, since `DoorContext` names them.
- **The sheet's files and tests are unchanged** (the composite's H2 edge; acceptance 11's diff). `pruneSheetDirectory`, the sheet's notifier, `SheetCount` and `sheet-counted.json` are neither called nor written.
- **The spine is loaded only for a difference.** A kind's `read`, `admit`, `known`, `stage`, `door` and `verdict` may load it; `stamp` and `watch` never do. The engine calls `read` only where a kind's stamp is not the one its held list was made under, or the hub wants a record it has no reason of its own to lack. The reason is in the code: a unit daemon re-executes after every release of the spine (`src/mawsd/spine-seam.ts`, "A unit daemon re-executes after a release"), so an engine that read at every start would load the spine at every start, and the machine would never be quiet.
- **Nothing logs content.** A log line may carry a kind's name, a record's or a press's id or key, a refusal's name and a count; never a body, a line, a receipt, a title or a notice's line. The hub's requests are logged as `hub-http.ts` logs them.
- **Every answer of the hub is held to its guard and to its call** (`isStoreListAnswer`, `isStoreRecordsAnswer`, `isStoreBytesAnswer`, `isStorePressesAnswer`, `isStoreAnswersAnswer`, `isStoreRefused`), and every body sent is one its guard takes. A guard holds a shape; the engine also holds an answer to what it sent: the link, the list and the kind it names, a wanted id among the list's entries, a taken record among the call's with its digest, a lacked hash among that record's own `bytes`, a confirmed or gone part among the batch's. Nothing local is opened or forgotten on the word of an answer that names something else. An answer out of shape or out of its call is a failure of the call, retried on its backoff.
- **The mawsd side imports types alone from the endpoint and the protocol package.** The endpoint module, `ws` and `org-protocol` are a chunk an unenrolled daemon never loads (`src/mawsd/endpoint-seam.ts`'s header); a runtime import of either from `src/mawsd/store-*.ts` would put it on every daemon's start path.
- **MAWS is public.** No host name, address, account or path of the owner's in code, fixtures, this document or the pull request. A fixture's hosts end in `.test`; a fixture's key is a word or the lowest UUID, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson).
- **Binding inheritance:** the composite's section 3 (the machine pushes what it holds, the hub asks for what it lacks; a list only from a whole read), section 4 (a press is the act as the door will take it; the bound is judged where the line is applied, so nothing here judges one; the road's order) and section 5 (what a machine checks). **Contracts:** Z1, Z2, Z3 as H0 built them; **Z6, the engine's side, is owned here** and is `StoreKind` under Interfaces.

### M1 — The link and the sync

**What exists at its end.** An endpoint given at least one kind lists `store` in its `hello`, says `store-ready` to a hub that listed it, and from the first `store-ask` keeps the hub's copy of each kind current: lists, records and files, in both forms, from a watch outside the spine. The test kind, the hub's double and the mawsd-side seam exist. Acceptance 1 to 5.

**What it touches.** New under `src/endpoint/store/`: the kind's interface, the store's calls over the hub, the sync, the engine that holds the link's state. Edited: `src/endpoint/hub-link.ts` (the `hello`'s capabilities from an option; `store-ready` up; `store-ask` down, held to `isStoreAsk`, as a hook), `src/endpoint/endpoint.ts` (one option, the engine built and fed the link's welcome, end and nudge, the policy's changes, a change of enrollment, `stop` and unenrolment), `src/endpoint/index.ts` (the kind's types), `src/endpoint/state/store.ts` and `state/unenroll.ts` (one file, `store-synced.json`), `src/endpoint/org-sync.ts` and `src/endpoint/enroll.ts` (a sync answers whether it caught up). New under `src/mawsd/`: `store-watch.ts`, `store-seam.ts`; edited: `endpoint-seam.ts` (`EndpointExtras.store`) and `daemon.ts` (the seam, with no kind). New under `test/endpoint/`: `store-hub.ts`, `store-kind.ts` and the suites.

**Interfaces.** Exposes `StoreKind`, `StoreEngine`'s deps, `STORE_TIMING`, the hub's double and the test kind (all under Interfaces). Consumes H0's package.

**Decisions that are this milestone's.**

- **The engine exists only where a kind was given.** `EndpointOptions.store` carries the kinds; with none, no engine is built, the `hello` lists what it lists today and no existing suite sees a difference. This is what lets H2 land ahead of every kind with nothing in use changed, and what keeps the sheet's suites, which read the endpoint's frames, unedited. *Lost:* an engine that always says `store-ready` and answers every press `switched-off`: it would tell the hub a machine syncs when it sends nothing.
- **The switch is no new setting.** A kind's `status.on` rides its list, and the engine sends an off kind's list empty whatever its read held (H0 refuses a list that says off and names a record); a press for a kind that is off is `switched-off` by its `admit`, and one for a kind the machine was not given by the check. A machine-wide switch was weighed and not built: the read-only setting already stops every press, and a machine with no kind has no engine.
- **The link's states and what each event does** are the table under Interfaces. Every call captures the link's epoch when it starts and its result is dropped when the epoch has moved; nothing is sent again under a link that ended.
- **A pass, for one kind, one at a time.** (1) `stamp()`. Where it equals the stamp the held list was made under, the held list is the candidate and nothing is read; otherwise `read()`, and a read that fails gives no list. The candidate's `readOnly` is the policy's as it is now, set before anything is compared. (2) Where the pass was not forced and the candidate is the list *last sent on this link*, and that list finished, the candidate's stamp is taken as the held one (a read that changed nothing must not be made again at every slow pass) and the pass stops. The list last sent is noted when its call starts, not when it is answered: H0's hub installs a list before its records, so a list that may have reached the hub is the hub's list whether or not its answer came back, and the list before it, though it finished, is no longer what the hub holds. (3) Send the list under the link's next number. (4) Where the answer wants records, they are sent from a read: the pass's own, or, where the candidate came from what was held, one made now; where that read's list is not the candidate, start again from (3) with it. One case waits instead of reading ("A hole", below). (5) Send the wanted records in the kind's own order, in batches within `STORE_RECORDS_MAX` and `storeCallFits`. (6) Send each file a taken record lacks, in record order, one at a time, yielding to a waiting pass between files, since a list must not wait behind a video. (7) A whole list has finished where everything wanted was taken and every file was sent or is a hole. A streams list has finished only when a list was answered with nothing wanted: after records were sent for a want the same list is sent again under the next number, from the read the pass holds, at most `STORE_TIMING.repass` times before the backoff, since H0's reconciliation can take three lists and an upload that succeeded says nothing of a stranger below `after`. (8) A finished list with its stamp and its holes becomes the held list, in memory and in `store-synced.json`. A pass is forced by a newly named link and by a `store-ask` with `lists`; it is asked for by the kind's `watch`, by the slow pass every `STORE_TIMING.pollMs`, by a change of the read-only setting, and by its own retry.
- **What is held across a restart** is, for each kind, its last finished list with the stamp it was made under, its holes, and the backoff of a pass that keeps failing (`store-synced.json`, in the endpoint's state directory, kept by `EndpointState` as `sheet-counted.json` is: one that does not hold its shape is nothing held, never a refusal). Losing it costs one read. It is what lets a restarted daemon send its list on the new link without a read (the constraint above); the composite's "it keeps nothing across a restart that it could lose" holds, since nothing depends on it. The backoff is kept for the reason `src/mawsd/sheet-watch.ts` keeps its own (`retry`): a daemon started again after every release must not ask at once for what it already asked for, so a pass that failed for a stamp is not read again for that stamp before its wait is over, whichever process asks. A pass that could not finish keeps its read in memory for its retries while the stamp stands, and drops it when the link ends.
- **What is kept belongs to one enrollment.** `store-synced.json`, and M3's `store-answered.json`, each name the authority they were made under (the org, the hub and the recovery key, as `records-authority.json` does) and the machine's ref. `enroll --replace` can install another authority with no unenrolment (`writeEnrollment` in `src/endpoint/enroll.ts`, which calls `claimRecords` for this reason), and a list or an unconfirmed receipt of the org before must not be sent to the hub after. So a file made under another authority or ref is nothing held and is moved aside where `claimRecords` moves its records, both are moved aside at unenrolment, and a change of enrollment ends the engine's link as an end does and drops everything it holds in memory.
- **The stamp is the kind's whole statement that a read might differ.** The slow pass compares stamps and reads nothing, and a call of `watch` only brings the next comparison forward: where the stamp has not moved, nothing is read. What changes with no write (the composite's example, an asking session that stopped) is the kind's to put in its stamp; a stamp of null means the kind cannot tell, and the pass reads. This narrows the composite's "a slow pass every few minutes for what changes with no write", for the constraint's reason; it is listed for the composite's writer.
- **A stub is made here.** Where `recordFits` is false the record sent is its envelope with `bytes` emptied and the body `{ stub: 'too-large', title, state }` from the kind's `stub`. A read whose records pass `STORE_LIST_MAX_ENTRIES`, whose streams pass `STORE_LIST_MAX_STREAMS` or whose status passes its bounds sends no list (H0: never part of one), logged once a stamp.
- **A streams kind** is listed and reconciled as H0's "A stream is a writer in a project" says: the entry's range, count and `streamDigest`; for each want, what lies above `after` where the machine counts `held` records up to it, else the whole stream.
- **`readOnly` in a list's status is the engine's**, from the endpoint's policy; `on`, `set` and `private` are the kind's.
- **What the hub's refusals do.** `stale-link`: the pass ends and nothing more is called until a `store-ask` names a link. `stale-list`, `list-reused`, and a record answered `not-listed` or `other-digest`: the pass starts again from a new number, at most `STORE_TIMING.repass` times before it falls to the backoff. `bad-shape` and `too-large` on a list or a records call: logged once, and the kind waits for its stamp to move or the link to change, since the same body would be refused again. On a file, `not-wanted` is passed over. Anything else (a timeout, a 5xx, a 401, an answer out of shape or out of its call) is retried from `STORE_TIMING.retry`.
- **A hole** is a file a taken record lacks that could not be sent for a reason of this machine's: the kind cannot open it, its bytes are not its name's (`hash-mismatch`), it is over the bound. It does not hold the pass's finish, since the same file would fail at every retry; it is not forgotten either, since a file that cannot be opened now may be there in a minute and nothing else would send it. A hole is a hash with its record's id and digest, kept with the held list and logged once a file. On the link where its record was taken it is tried again from `STORE_TIMING.retry` by opening and sending the file alone: H0's hub takes a file that a record it holds lacks, so that needs no record and no read. It closes when its file is sent or when a list names its record under another digest or not at all. A `not-wanted` for a hole says the hub does not hold its record as lacking it, which the engine cannot tell from a hub that lost the record: the hole is dropped and the kind is read at its next pass, under the kept backoff. **The one want that is not read for at once:** the candidate came from what was held, every wanted record has a standing hole, and the hub's `store-ask` did not say `lists`. As far as either side has said, the hub then lacks only files this machine could not send, and a read would otherwise be made at every start for as long as a file stays bad; the holes are tried, and the read waits for the kept backoff. `lists` is true only where the hub holds no list at all for the machine (H1's ruling), not where it lost one record: a hub that lost everything says `lists` and is read for at once, and a hub that lost one record with a standing hole is read for when the kept backoff is over, which the backoff's cap bounds. Nothing else in the pass depends on `lists` meaning more than that.
- **A file is streamed, never held whole.** `hubRequest` reads a JSON answer whole under a 30-second deadline; a 64 MiB file needs neither. The store's calls add a PUT that streams from the kind's path (M1) and a GET that streams to disk (built in M3 with its one consumer, the press's fetch), each under a stall bound (`STORE_TIMING.stallMs` with no byte moved) in place of a total deadline, through the same `HubDeps.fetch` and the machine's credential. **A PUT carries a `Content-Length` equal to the size its record's envelope names**, and H0's hub, as H1 builds it, refuses anything else `bad-shape` (400), a chunked body among it. So the upload is not a bare stream body, which `fetch` sends chunked: it is a file-backed Blob (`fs.openAsBlob`), which `fetch` streams with its length set and never reads whole. A file whose size on disk is not the size its envelope names is not sent: it is a hole, as a `hash-mismatch` is, since its bytes are not what the record says. The hub's double holds the same rule.
- **The engine says whether a kind is synced on the present link** (`StoreEngine.syncs(kind)`, under Interfaces): true exactly where a link is named, the kind was given, the hub has answered a list of that kind sent on this link, and that list said the kind is on; false from the moment the link ends, the enrollment changes or the engine stops. `Endpoint` holds the engine where its own modules can ask it. The reason: the composite's section 8 has the machine's older `notify` frame say which cause moved its count, and H1 made that a promise: an endpoint sends `cause` only for a kind it syncs to the store on that link, and the hub leaves the older push unsent on that word alone. So the answer must be false whenever the store's own notice might not come: before the first list of a link is answered, and after the link ends. H4 and H5 read it from the endpoint's notifier; nothing in H2 calls it, H2 sends no `cause`, and `notify.ts` is not edited. Its tests pin: false before a list is answered, true after, false after the link ends, and false for a kind that is off.
- **The watch outside the spine** is `src/mawsd/store-watch.ts`: a helper a kind builds its `watch` from, which follows directories with `watchTree` under the kind's own prune, debounces, and looks again for a root that is not there yet. It keeps nothing on disk and decides nothing; the engine's slow pass is the fallback for a lost file event (the sheet's holder's third trap). `src/mawsd/store-seam.ts` makes `EndpointExtras.store` from the daemon's kinds, and gives a kind `spine.ensure('event')` for its reads, which wakes no engine host.
- **The org's state, read afresh, means caught up.** `syncAndPromote` swallows a failed read today, `fetchOrgState` casts whatever JSON it was sent, and `EndpointOrg.sync` adopts a prefix when its page budget runs out and adopts nothing, with no refusal, from an empty view; so nothing today can tell a state that reached the hub's head from one that did not, and a device's removal can sit on the page not read. `EndpointOrg.sync`'s result and `syncAndPromote`'s gain `caughtUp`, defined on the read after the head (the forward read: a recovery's probes of older bases come after it and their pages say nothing of it): every page of that read was a view in shape; its last page said nothing follows and named a head that is a signed state; nothing served was refused, a rollback and a fork as `#refusal` names them today among it; and once the adoption ran, the endpoint's head is that state by its hash, or the endpoint's chain window holds that state below its head (an adoption from another carrier went past it meanwhile). Version order alone proves nothing, and a hub that serves a head older than the machine's is refused as a rollback today and stays so: its presses wait until the hub has caught up with the machine. The engine's dep `readOrg()` is a read begun after the call (`Endpoint`'s `#syncAfter`) answering that flag; a read that did not catch up is tried again from `STORE_TIMING.orgRetry`. M1 builds the dep and the link's `fresh` state; M3 is its consumer.
- **The hub's double is held to H0, not to this engine.** `test/endpoint/store-hub.ts` checks every body with H0's guards, keeps H0's fences (the link against the present one and the highest taken; a list's number; `list-reused`; records against the latest list; bytes against what held records lack), and answers H0's refusals. Its own suite replays `STORE_TRANSCRIPTS` and `pressTranscripts` against it step by step. A step the double cannot be brought to answer as written is reported, not skipped: it is a disagreement between two readings of H0, which H1 must hear. One such gap, ruled by the store design's holder on 2026-12-03 and to be written into Z1: a stream record sent at a sequence the hub holds under another digest **replaces** the held record and is answered `taken` with the sent digest, as an updated record of a whole kind is (the machine is the only writer; a refusal would loop, since the next pass's stream digest would still disagree); an identical repeat changes nothing and is confirmed under its own digest. The engine's check that every answer is within its call stands under this rule.
- **As built (M1, reviewed clean).** These settle what the decisions above left to the executor, and M3 builds on them.
  - *Two kept deadlines, not one.* The kept retry in `store-synced.json` says what it holds back: `what: 'pass'` (a pass that failed holds back every pass for that stamp, the held list's reuse among it, so a restart does not retry at once) or `what: 'read'` (a hole-only want holds back only the read, so the held list still goes out on a new link). A pass that changes nothing clears neither.
  - *A null stamp is never held*, so a kind that cannot tell is read at every pass.
  - *One queue per kind* runs passes and hole retries alike, one file at a time, with a waiting list going first between files. When a list finishes, every kept hole is attached to that link, so a hole is retried after a reconnect or restart in both forms.
  - *Upload failures.* A file gone between `open` and `fs.openAsBlob` is a hole. A hub `bad-shape` on a PUT is a failed call on the backoff, not a hole: the size is checked before the send, so the hub's refusal is unexplained.
  - *`caughtUp`*, beyond the definition above: every page of the forward read carries `chain` and `more`; the served head is no older than any head a page named; and the served version is at least the endpoint's head version when the read began.
  - *`store-synced.json` is read only when an engine first asks for it*, and a file that cannot be read safely counts as absent, so it can never stop an endpoint from starting.
  - *Nothing of an error a kind throws is logged*, neither its message nor its name: the line says what failed and names the kind.
  - *Order.* `Endpoint` starts the engine once its state directory is whole and stops it after the hub link.
  - *The gate's evidence.* `scripts/ci-gate.sh` saves only each job's conclusion; per-suite results are read with `gh run view <id> --log`.
- **Pitfalls seen in the code.** `HubLink` sends a fixed capability list in `#connect` and ignores a frame kind it does not know with one log line; `Endpoint`'s `welcome` hook calls `syncNow()`, which returns a read already in flight, begun perhaps before the welcome. `test/endpoint/hub-link.test.ts` is in `TIMING_NODE_TESTS` (`vitest.config.ts`); a new suite that waits on real timers belongs there too, and one that injects its clock does not. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module (`src/mawsd/sheet-quiet.test.ts` is one); `store-quiet.test.ts` joins that list.

**What it does not touch.** The presses and answers calls beyond their place in the double; `press-check.ts`; any kind; `apps/`; the sheet's files; `src/shared/ipc/wire.ts`.

**What it proves.** Acceptance 1 to 5. Beyond them its tests pin: a pass asked for during a pass runs once more after it and not twice; a change during a file's upload sends the next list before the next file; a change of the read-only setting alone sends a list whose status says so, with no read; a result arriving after its link ended changes nothing; `store-synced.json` out of shape, or made under another authority, is nothing held; a sync of the org's state whose view is an empty object, or whose pages ran out, is not caught up.

### M2 — The press check

**What exists at its end.** `src/endpoint/press-check.ts`, the module that decides whether a handed press may reach a door, with its suite. Nothing calls it yet. Acceptance 6's refusals as verdicts, 7's last sentence as far as one judgment and its step show it, and 11.

**What it touches.** New: `src/endpoint/press-check.ts`, `test/endpoint/press-check.test.ts`. Read, not edited: `sheet-standing.ts`, `authorize.ts`, `grants.ts`, `policy.ts`, `org-sync.ts`.

**Interfaces.** Exposes `judgePress` and its types (under Interfaces). Consumes `PressTarget` and `KindAdmit` from M1, `checkPress` from H0, `Authorizer.ranks`, `prepareSheetStanding` and `judgedOnce`.

**Decisions that are this milestone's.**

- **One module, beside `authorize.ts`, and it alone judges** (the composite's H2 edge). A kind names what a press is aimed at (`PressTarget`); it never says whether the member may. So a kind added later cannot forget the check or write a looser one.
- **The order**, the first that fails answering: the link is named and the org's state was read afresh on it, and the head is not too old (`EndpointOrg.actionsRefusal`), else *wait*; `checkPress` with the head, the machine's ref, the present link's `sites` and the clock (its refusal and detail as they are; `too-new` is *wait*); the kind, else `switched-off`; the kind's `admit` (its refusal, or *wait*); the read-only setting, else `read-only`; the standing, else `not-theirs` or *wait*. H0 names the check's parts as `checkPress`, standing, read-only and the switch; the kind is asked before the standing here because only the kind can say what the press is aimed at, and all of it comes before the key, which is what H0's order is for.
- **A judgment is good for one synchronous step, and everything it rests on is looked at in that step.** A judgment that holds answers a step function. The caller makes a judgment afresh, from the top, before each thing it hands a press to (`stage`, then `door`: M3), calls the step, and makes the hand-over in the same synchronous step as a step that answered *holds*. The step, every time it runs and on the continuation after a standing prepared once more as well, answers *holds* only where all of these are as the judgment found them: the link's epoch; the state fresh on it; the head and the certificates, the very objects `checkPress` and the ranks were read against; the head not too old; the link's `sites`, the very list; the press's `signed` within both of `checkPress`'s bounds by the clock as it reads in that step (a clock set back can put a press ahead again); the judgment itself no older than `STORE_TIMING.judgedMs` by that clock, and the clock not behind the judgment's; the read-only setting off; the kind's admission (`KindAdmit`'s `stands()`). It answers `read-only` and `too-old` as refusals and everything else that moved, a press ahead of the clock and a judgment grown old among it, as *moved*, on which the caller judges again from the top, once, and then waits. Two traps this closes. `judgedOnce` prepares the standing again when ranks are no longer current, and ranks stop being current when a new head is adopted or the policy changes (`Authorizer`'s stamp holds both); a new head can drop the device and a new policy can be read-only, and a standing prepared again says nothing of either: re-reading the ranks is not re-proving the press, so these checks sit inside the function `judgedOnce` is given to judge with, which it calls again on its continuation. And ranks are computed for the time they were asked at (`machineOwnerMembers` reads a delegation's dates then) while `current()` compares no clock, so a judgment is not kept across a fetch or a `stage` that can take minutes: it is made again. A judgment also awaits inside itself (`prepareSheetStanding` reads the ranks and then waits on a spine that may be cold), which is why the step holds it to `judgedMs`: a judgment that took longer is made again, with the spine now warm.
- **Standing on the machine** is `SessionRanks.ownsMachine()` of `Authorizer.ranks(member, now)`: an owner as the head and its certificates give them, read where every other decision reads them, and void once `current()` is false.
- **Standing on a sheet is the sheet's own step, on the machine's own record** (the sheet's holder's advice, taken but for one thing): `prepareSheetStanding(member, …)`, then through `judgedOnce` the step `standing(session, 'own')`. The floor is `'own'` for every signer, a native device's press as well: `classFloor` is the sealed channel's rule and would give the app `converse`. **No pair is passed as `answered`.** The holder advised passing the pair a press's bound names, so that a press shown before a move is judged on the newer keeper; but `standingOver` judges `answered` *in place of* the record's pair when its generation is higher, the parameter is for a pair the machine itself read, and a press's pair is a signer's claim: a member who owns some session could name it as the keeper of another's sheet with a generation above the record's and be judged an owner. `actions.ts` sets the judged pair over whatever a device sent for the same reason. Judged with no `answered`, a press shown before a move is judged on the record's keeper as the machine holds it now, which is what the holder's advice wanted; where the machine's inventory is behind a move, the door says moved, which is a wait. `holds` carries the pair the verdict named, which is what the door is given: the pair a press was shown would be refused as moved by every door after a move. `lost` is `not-theirs` (it is also a session the index no longer places). `unavailable`, with `unread` or without, a second `moved`, and `SheetUnavailable` are *wait*; a record that stays unreadable keeps its press handed until the hub expires it, logged once a record. The session is never the empty string (`NO_SESSION` answers `lost` before any session is read): a target naming one is `malformed`.
- **`detail`** is `checkPress`'s code where it gave one, and otherwise a word of at most 64 characters from this module's own list; never a session, a member or text from a press.
- **What a kind is handed after the check**, for its door: the pair judged and the prepared step (`DoorContext.kept`, `.standing`), so a sheet's receipt can be cut with `outcomeAsSeen(step, receipt, 'own')` by the kind before the engine stores it.

**What it does not touch.** The presses call, the answered record, any door. `authorize.ts`, `sheet-standing.ts` and `actions.ts` are not edited.

**What it proves.** Acceptance 6 (each refusal as the verdict of `judgePress`, over `StoreSigner`'s org), 7's last sentence for one judgment and its step, and 11. Beyond them: a certified press is taken only where `sites` names its passkey's relying party, and with `sites` empty only a native device's press holds; a member who holds a grant on the machine and is no owner is `not-theirs`; a head adopted between the judgment and the step makes the step answer *moved* whether or not it changed anything of the press; a judgment older than `judgedMs` at its step, and one whose clock went back, answer *moved*; with the grant ledger changed between the two (ranks not current, the head the same) and the read-only setting turned on in the same moment, the step's continuation answers `read-only`, not *holds*; a kind whose `stands()` turned false answers *moved*.

### M3 — The road, the answers, and the acceptance

**What exists at its end.** The engine asks for presses, takes each along the road of the composite's section 4 as H0 fixed its order, and answers; the record of what was answered is kept and confirmed. Acceptance 6 to 10 end to end and 12; then the whole acceptance, run as written.

**What it touches.** New under `src/endpoint/store/`: the road and the record of answers; the engine gains the sweep. Edited: `src/endpoint/endpoint.ts` (the check's context), `state/store.ts` and `state/unenroll.ts` (`store-answered.json`), `docs/tech-debt-tracker.md` (one entry, the verdicts a lost record of answers loses). New suites under `test/endpoint/`; `test/endpoint/store-kind.ts` gains its door.

**Interfaces.** Consumes M1's engine, calls and double, and M2's `judgePress`. Exposes nothing new to a kind: `StoreKind` was whole in M1.

**Decisions that are this milestone's.**

- **No press is asked for until one could be applied.** The presses call makes a waiting press handed, and a handed press cannot be cancelled (the composite's section 4). So a sweep starts only where the link is named, the state is fresh on it and the head is not too old. A read-only machine does sweep: read-only is the owner's setting and a refusal that ends the press.
- **A sweep** is H0's: from `after: null`, page by page, each press in the order handed, one at a time; a `store-ask` with `presses`, the state becoming fresh, and the sweep's own retry each ask for one, and one asked for during a sweep runs after it. A sweep that left a press waiting is tried again from `STORE_TIMING.pressRetry`; a wait whose reason is *moved* is judged again at once, once.
- **The road for one press**, in H0's order: (1) `judgePress`; a refusal is the answer. (2) The key, first in the record of answers: where it holds this key with this fingerprint, the answer is what was first answered, which is queued to be sent again whether or not an earlier copy was confirmed (a hub that hands a press again does not hold its answer), its lines' verdicts waiting on the new confirmation, and nothing more is done; with another fingerprint the press is neither applied nor answered, logged once. Then at the door, by the kind's `known`, called in the step of the first judgment as a door is and handed the same pair and step: an answer is the press's answer, cut by the kind as a door's is, written and sent as a door's is, with no file fetched and nothing staged. (3) New: each file the press names is fetched to a private scratch directory under the endpoint's state directory, its SHA-256 and size checked, removed when the attempt ends; then a judgment, its step and, in that step, `stage`; then a judgment, its step and, in that step, `door`. (4) The door's answer is written to the record of answers before it is sent.
- **The lookup at the door comes before a press's files** (the composite's section 4: file work is for a key that is new). A press the door applied and the engine did not record (a crash, a write refused) is handed again; were its files fetched first, a file the hub no longer has would end it `file-missing` though it was applied, and `stage` would run twice. So a kind that takes files (`stage`) must also give `known`, which reads what its door first answered for the press's keys and applies nothing; the engine refuses to start with a kind that has one and not the other. A kind that takes no file may leave `known` out: its door answers a known key before it reads the record (Z6 asks that of every door), so running it is the lookup.
- **A key's first answer is the only one.** The record of answers takes a refusal or a receipt for a key once and never another. So a press answered and then handed again while the machine is read-only, or after its member lost the machine, is sent what it was first sent: the judgment refuses it now, and the refusal is dropped where an answer is held.
- **The receipt is stored as the kind returned it** and sent unchanged at every resend (Z3: an answer never changes). A kind that must cut a session's name does it once, in `door` or in `known`, with the step it was handed.
- **Verdicts.** A receipt may name the lines whose verdict follows (`DoorAnswer.verdicts`). Each is read with the kind's `verdict` after a pass of that kind that found its stamp moved, and at a sweep's end; it is sent only once its press's receipt was confirmed; `'never'` ends the wait for that line.
- **The record of answers is a journal, and its loss is a stated limit.** Once the hub has a press's receipt it hands that press no more, so the lines still owed a verdict are known only to `store-answered.json`. The file is written whole and renamed into place as every state file is. One that does not hold its shape is moved aside under a `stale-` name, never written over, and logged; the engine then starts with nothing held, which is safe for every press not yet answered (its door remembers its key) and loses the verdicts still owed: the page shows those presses' receipts and no verdict, and the copy shows what became of their records. That limit goes in `docs/tech-debt-tracker.md` with this reason: recovering it needs the hub to say which answered presses lack a verdict, which is no call of H0's.
- **Confirmation.** Parts not yet confirmed are sent in batches within `STORE_RECORDS_MAX` and a call, after each page of a sweep and from `STORE_TIMING.answerRetry` while any remain. `confirmed`: the part is kept as it was sent `STORE_TIMING.keepMs` more (a week; Z3), so a hub that lost it and hands the press again is answered the same from the record. `gone`: forgotten at once. Named in neither: sent again. An entry is dropped `STORE_PRESS_MAX_AGE_MS` and a week after its press was signed whatever the hub said, so the file is bounded with the hub away.
- **A press out of shape has an entry of its own kind.** H0's page holds a handed press to its key and the hub's time and no more, so a `malformed` press has no fingerprint, kind or signing time to keep. Its entry holds the key, the refusal and the hub's `recorded`, from which its 30 days and a week are counted, and is marked shapeless. It answers only a handed press under that key that again fails its shape; a press in shape under that key is neither applied nor answered, as under any key held with another fingerprint.
- **What ends a press and what waits** is H0's Z3 and nothing is added: a refusal is sent only for what will not come right. A fetch that failed for the network, a door or a `stage` that says wait, `too-new`, *moved* twice and every *wait* of the check send nothing. A fetch answered `not-found`, bytes that are not their name's and a file over `STORE_FILE_MAX_BYTES` are `file-missing`.
- **The door is not run once its link ended.** The step's epoch check gives this; it costs a retry on the next link and keeps "on the present link" exact.
- **A kind that awaits before its door runs** (a spine load, a process started) leaves a gap the engine's step cannot see. It is a gap of the door's own start, as from every surface; what a kind can hold to is that `door` does nothing but run the door, which is said under Z6.
- **One way to a door** (acceptance 12): a source test in the pattern of `test/one-predicate.test.ts` reads `src/endpoint/` and fails on a second file that calls a kind's `door`, `stage` or `known`.

**What it does not touch.** `press-check.ts` beyond what its review left open; any kind; the hub; the sheet's files. No record is read: the bound is the door's to judge.

**What it proves.** Acceptance 6 to 10 and 12, then the Acceptance section as written (Concrete Steps). Beyond them: a first page of presses whose door says wait does not keep a later page from being reached; `store-answered.json` out of shape is moved aside and nothing is held; a verdict whose receipt the hub named `gone` is never sent; an answers call whose answer confirms a part it was not sent forgets nothing; the engine refuses a kind with `stage` and no `known`.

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
  | { of: 'sheet'; session: string };                             // an owner of the record's keeper as the machine holds it, by sheet-standing.ts
export type KindAdmit =
  | { ok: true; target: PressTarget; stands(): boolean }          // stands: synchronous; false once anything admit read has moved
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
  /** What the door first answered for this press's keys, read without applying anything; null: the door does not know them. A kind with `stage` must give it. */
  known?(press: Press, ctx: Pick<DoorContext, 'kept' | 'standing'>): Promise<DoorAnswer | null>;
  /** Runs the door, and does nothing else before it. */
  door(press: Press, ctx: DoorContext): Promise<DoorAnswer>;
  /** A line's verdict from the record, by its key; null: not yet; 'never': it will not come. Absent where no receipt names one. */
  verdict?(press: { key: string; record: string | null }, line: string): Promise<Record<string, unknown> | null | 'never'>;
};
```

What a kind must hold to, which the engine relies on and cannot check:

- **Its door applies a key once and answers its first verdict again**, before it reads the record, for longer than a press can arrive (30 days). The engine's own record of answers can be lost; the door's cannot.
- **`read` is whole or nothing**, at one moment of the source; **`stamp` moves whenever a read would differ**, private counts and what a read computes among it; `stamp` and `watch` load no spine, and `watch` alone moves nothing: it only brings the next comparison of stamps forward.
- **The envelope is the kind's**: `whose` with the owners as the machine reads them, `lapses`, `bytes`, and a `notice` whose id is the same every time the record is sent for the same cause. The engine keeps nothing to know a first sync by (H0: the hub's baseline).
- **A private record is not in a read**; it is counted in `status.private`.
- **A receipt is the door's printed object** and is returned already cut to what the pressing member may be sent, by `door` and by `known` alike (a door that remembers a key remembers its raw answer, and who may read it is judged afresh); **`wait`** is for whatever may still come right, a busy or timed-out door and a sheet's exit 6 among it (the sheet's holder's ruling: with the verdict's pair given to the door, exit 6 is a race with a keeper's move and the next judgment takes the new pair).
- **`admit` reads nothing the press did not sign** beyond the kind's own switch and door version, and its `stands()` says, with no await, whether those are still as it read them. It names a sheet by its storage session and nothing of the pair the press was shown: that pair is a signer's claim, and the check judges the machine's own record.
- **`known` and the door agree**: for a key the door applied, `known` answers what running the door again would. **`door` runs the door and nothing before it**: whatever a kind must prepare belongs in `admit` or `stage`, which are followed by a judgment; `door` is not.
- A third target, a session at a rank (H5's reply: one who may converse), is an addition to `PressTarget` and to `press-check.ts` together, reviewed as this module was.

### The engine (`src/endpoint/store/`)

```ts
export type StoreEngineDeps = {
  kinds: readonly StoreKind[];
  target(): { hub: string; credentials: Credentials; ref: string } | null;   // the enrollment's, as HubLink's
  http: HubDeps;
  send(frame: StoreReadyFrame): boolean;                                      // HubLink.send
  readOrg(): Promise<boolean>;            // a read begun after the call; true: it caught up (M1, "read afresh, means caught up")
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
  enrollmentChanged(): void;                                 // as an end; everything held in memory is dropped
  syncs(kind: string): boolean;                              // a list of this kind sent on the present link was answered, and said on (M1)
  link(): { epoch: number; fresh: boolean; sites: readonly string[] } | null;   // the present link, for M3's check context; null: none named
  stop(): Promise<void>;
}
export const STORE_TIMING: StoreTiming;
```

`STORE_TIMING`, each a suite's seam: `pollMs` 60,000 (the slow pass, the sheet watch's own); `retry` from 5 s doubling to 10 min, with jitter (a pass); `repass` 3; `orgRetry` from 2 s doubling to 60 s (the read of the org's state while the link is named and not fresh); `pressRetry` from 15 s doubling to 10 min (a sweep that left a press waiting); `answerRetry` the same (parts not confirmed); `keepMs` 7 days; `stallMs` 30,000 (a file's transfer with no byte moved); `judgedMs` 10,000 (how old a judgment may be at its step).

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

`store-synced.json`: `{ v: 1, of: <the authority and the ref>, kinds: { [kind]: { stamp: string, list: <the list's body less v, link and list>, holes: { [sha256]: <record id> }, retry: { of: <stamp>, at, tries } | null } } }`. `store-answered.json`: `{ v: 1, of: <the authority and the ref>, presses: { [key]: <an entry> } }`, an entry being `{ fingerprint, kind, record, signed, first: { part: 'refusal' | 'receipt', at, body, confirmed: <time> | null }, lines: { [line]: { at, body, confirmed } | null } }` or, for a press out of shape, `{ shapeless: true, recorded, first: <a refusal, as above> }`. Both are strict shapes kept by `EndpointState`; their exact fields are the executor's, their contents as said.

### The press check (`src/endpoint/press-check.ts`)

```ts
export type PressCheckContext = {
  ref(): string | null;
  org(): { head: SignedOrgState; certificates: Certificates; tooOld: boolean } | null;
  link(): { epoch: number; fresh: boolean; sites: readonly string[] } | null;   // null: no link is named; `sites` the same array until a store-ask replaces it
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

`step` follows `sheet-standing.ts`'s rule for a hand-over: called in the step of the hand-over, it answers what holds now, or a promise of the next step where the standing had to be prepared once more (`judgedOnce`'s own shape). What it looks at each time, and what `moved` is, is M2's "A judgment is good for one synchronous step".

### Test support

- `test/endpoint/store-hub.ts`: the hub's double, an object that answers the six calls of `STORE_PATHS` through an injected `fetch` and plays the relay's side of the two frames. Seams: wipe a machine's copy; record a press as a member would (`StoredPress`); delay, drop or fail a call; lose an answer after taking it (`lose()`); break H0's one-intake-per-key rule on purpose (`breakIntake()`), for a test that needs a key reused; read what it holds (records whole or not, files, each press's fate as `PressFate`).
- `test/endpoint/store-kind.ts`: the kind made for the test, over a scratch directory. A record is a JSON file with a revision, owners and files; its stamp is the directory's names, sizes and modification times; its door applies an act once by its line's key, kept in a file of its own, moves the record's revision and answers `{ verdict: 'applied' | 'stale', … }`; it takes files and gives `known` from that same file of keys; options make it a streams kind, a sheet-aimed kind, one whose door says wait or whose verdicts come later, one whose switch or `stands()` a test turns, and one whose spine stand-in counts its loads and their trigger.
- `org-protocol/test-support`'s `StoreSigner` signs every press of the suites; `org-protocol/vectors`' `STORE_TRANSCRIPTS` and `pressTranscripts` are what the double is held to.

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. H0's document lists sixteen more; they stand as it wrote them.

1. **Section 3, "a slow pass every few minutes for what changes with no write, such as an asking session stopping"** (advisory; overturned here). *Proposed:* "a slow pass every minute that compares each kind's stamp and reads nothing; what changes with no write is the kind's to put in its stamp or to tell through its watch, since a read loads the spine and a daemon re-executes after each release."
2. **Section 3, "it keeps nothing across a restart that it could lose".** *Proposed:* add "It keeps each kind's last whole list with its stamp, which a restart sends on the new link with no read; losing it costs a read."
3. **Section 10, "A press names the pair it was shown. The endpoint judges the newer pair as it does for a put today"**, and section 4's bound "with the record's keeper and generation". *Proposed:* "A press may say the pair it was shown, for the page's use; a machine judges a sheet press on its own record's keeper and gives the door the pair it judged. The pair in a press is a signer's claim and is never judged: `sheet-standing.ts` would judge a claimed pair of a higher generation in place of the record's." The sheet's holder advised passing it; the buildability review showed what it admits.
4. **Section 4, "The answer", a sheet's "that the record moved" as a receipt.** *Proposed* (the sheet's holder's ruling of 2026-12-03, relayed): the machine gives the door the pair its own judgment named, so a door's "moved" is a race with a keeper's move and is no answer: the press stays handed and is judged again. "Fell back" stays an answer.
5. **Section 5, rule 3, "It is read when the press arrives and again as the line is handed to the door".** *Proposed:* "Rules 1 to 5 are all judged when the press arrives, again before its files are staged and again as it is handed to the door, each time from the top: a standing read again says nothing of the device, the setting or the press's age." And rule 2, "has read the org's state afresh": add "to the head the hub served: a read that stopped short of it, or was answered with nothing, is not one."
6. **H2's acceptance, "a change on disk reaches the hub with the spine released".** *Proposed:* add "and a restart, a reconnect and a slow pass with nothing changed load no spine."
7. **Z6, "what a kind's door must do".** *Proposed:* add the engine's side as built: the functions of `StoreKind`, that a kind which takes files can say what its door first answered for a key without applying anything, that a kind names a press's target and never judges it, and that a stamp must move whenever a read would differ.
8. **Verification, and H3's acceptance.** The engine is proved against a double of the hub held to H0's transcripts, and H1 against a scripted machine. Nothing in H1 or H2 runs the two together. *Proposed:* H3's acceptance opens with the engine against the hub's local runner (`test/endpoint/local-hub.ts`), a `.local.test.ts` with the test kind, before the board's kind is added to it.

9. **Section 4, "keeps it until the hub has confirmed it and a week more".** *Proposed:* add "A line's verdict that is still owed is known only to the machine's record of answers once the hub holds the receipt; a machine that loses that record sends no verdict for those presses (a stated limit, in the tech-debt tracker)."

## Outcomes & Retrospective

Pending: written at the finish, after the branch review.
