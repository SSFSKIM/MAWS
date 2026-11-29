# Question sheet, C6.1 — the endpoint carries the sheet: execution (2026-11-28)

> **Composite:** `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child **C6.1** (The endpoint carries the sheet). **Parent pin:** `6adb5c54f` (the composite as MAWS master holds it, merged into this branch at `115ccfa46` before M1; the document was written against `1808077d4`, and what changed between the two is the composite taking this document's five entries for its writer). **Ticket:** MAWS board #871, under #600. The child's section in the composite ("### C6.1: The endpoint carries the sheet") is its spec. The composite's sections 1 to 4 are its design, binding where marked: the carrier (§1), the one resolver, standing checked again at every hand-over, and the `by` stamp (§2), the view of what can be acted on (§4). It owns the contracts Y1 and Y2 and fixes their shapes here. The composite's parent, `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, is read for its §3, §4, §8 and its contracts X1, X2 and X5. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Written against:** this branch's code at `4f231cfd7`; every fact below about what exists was read there, and each names its file and symbol. Master was merged in at `115ccfa46` before M1 (the composite's later commits, the local sheet page on by default, the owner's observation set 4's launch flags); its changes to `src/endpoint/` (`authorize.ts`'s `settings` ceiling read, `calls.ts`'s `engine.models`, `offers.ts`, `capabilities.ts`'s `rl2.engine-models`) and to the attention service (`session.setPermissionMode`'s intercept) leave every fact below true. `WIRE_MINOR` on master is still 66 and `RL2_PROTOCOL.minor` 18. The parent's C5 is being built beside this child on branch `question-sheet-c5`; the files the two share are listed under "Constraints on every milestone".
>
> **Read before M1:** the composite whole; C3's plan `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md` (its "Words", S5 to S7, S15, §B to §E, §G); the opening comments of `src/endpoint/authorize.ts`, `targets.ts`, `calls.ts`, `actions.ts`, `queries.ts`, `subscriptions.ts`, `stream-window.ts` and `attention-feed.ts`, which are the endpoint's design in the place it is built.

After this child, a device that may view a session on another machine can read that session's question sheet through the machine's endpoint, fetch a reference's body, and follow the sheet as it changes; a device that may converse with the session can answer, dismiss and take back. It holds for a terminal session and for a MAWS-run session, running or stopped, because both are read from the same record by the same service and written through the same door. The session is named by its engine session id, and one rule decides whose it is, asked again each time something of the sheet is handed to a device.

Nobody sees a change until a device asks. The MAWS app asks for none of this until C6.2 and the phone until C6.3, so this child is proven with test devices over the sealed channel and, once, live on a Mac with a scratch device against a real record and the real door. The phone's device class is offered none of it here.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-28) This document written against this branch at `4f231cfd7`.
- [x] (2026-11-28) The document's buildability review: twelve findings and one correction of a stated fact, all taken; the composite's writer ruled on the seven that turned on the design.
- [x] (2026-11-28) The re-check of that repair: eight findings, all taken (the composite at `1808077d4`). It is the document's last review: the milestones' task reviews and the branch review check it from here.
- [x] (2026-11-29 00:55Z) M1 — The shapes, the wire and the service's remote side. Gates green (runs 46203428304, 46206812237 on the review fixes); task review clean after one fix round.
- [x] (2026-11-29 05:20Z) M2 — The resolver, the standing check, the rows, the act and its query. Gates green (runs 46214379364; 46219536774 and 46223495430 on the review fixes); task review clean after two fix rounds.
- [x] (2026-11-29 09:40Z) M3 — The `sheet` feed, the attention feed's cut and silence, the capability. Gates green (run 46230154651; 46234254994 and 46237307442 on the review fixes); task review clean after two fix rounds, one finding shipped with and logged in `docs/tech-debt-tracker.md` (the order of coalesced attention changes under backpressure).
- [x] (2026-11-29 19:30Z) The branch review (high rung): eight findings, then five in its re-read, then one in a narrow confirmation, all fixed (f9979fd8b, f2916f4a2, 014fa54da; gates 46244375559, 46283012748, 46285733086). The order side channel, logged at M3, was fixed by the coordinator's ruling.
- [ ] The landing (M1 to M3, one pull request): #915 opened 2026-11-29 on `acdac8280`, with hosted class 1a green but for two unit reds on code the branch does not touch (named in its description); M4 follows in a pull request stacked on it.
- [x] (2026-11-29 20:30Z) M4 — Live on a Mac, the acceptance as written, the record. Steps 1 to 10 (6a included) passed whole on a second Mac on `3d0eaaeee` (branch `question-sheet-c6-1-live`, cut at the landing's head `acdac8280`; static green, run 46293172347); no defect in shipped code; US$0.0125 of Haiku across four attempts. Notes: `spikes/question-sheet-c6-1-live/RUN.md`.

## Words this document adds

The composite's parent defines terminal session, MAWS-run session, sheet, question, asker, surface and the record's parts. C2's plan adds the record (one session's sheet directory) and **the door** (`sminos sheet put`, the one writer's entrance). C3's plan adds the model, the spine, the stand-in door (`test/support/fake-sminos-cli.mjs`) and the surface's memory. Added here:

- **Lane A** and **lane B** are the code's names for the two kinds of session: a terminal session is lane A, a MAWS-run session lane B (`SessionTarget` in `src/endpoint/sources.ts`). The prose says terminal and MAWS-run; a type or a field says the lane.
- **sminos's record** of a session is what the endpoint authorizes by: the owners, access and shares sminos reports for an engine session on RL10 (`SessionRecord`, `RecordSource` in `src/endpoint/sources.ts`; filled by `Members` in `src/endpoint/rl10/members.ts`). It is not the sheet's record. **The index's record** is the spine's `SessionRecord` of an app session (`src/shared/graph/session.ts`), which names the engine session the app session runs now.
- **The resolver** is the composite's one rule from an engine session id to a session (§P4). **The binding** of an engine session id is what the index says of it: which app session's record names it now, and that record's spawner. **A placement** is the resolver's answer: a target a rank is read on, or none.
- **A publication** is anything of a sheet handed to a device: a call's `result`, an act's `done`, a query's `queried`, a feed's `ev` or snapshot page. Its **hand-over** is the step it is given to the channel (`RemoteChannel.send`, or a subscription's message taken by the channel's stream window); sealing comes after and is queued. **The standing check** is the resolver and the rank evaluated, synchronously, in the step of one hand-over (§P4). **Admission** is the step an act is accepted and sent to its ledger.
- **The view** is the composite's remote view: what of a sheet can be acted on, as a sequence of **items** cut into **pages**. **A cut** is one such cutting, named by a digest of all its items. **A stub** stands in a page for an item too large for one. **A lookup** answers what became of named keys and how named questions closed.
- **The claim** is what the endpoint hands the machine's ledger with an act (`machine.op`'s `claim`, `src/shared/ipc/schema/machine.ts`): who asked, verified by the endpoint, never read from the caller's args.
- **A test device** is `TestDevice` of `apps/org-protocol/test-support/test-device.ts`: a device with real keys on a real sealed channel, in a suite's hands.
- **Both sides listed `rl2.sheet`** means: the device named it in its `h1`, and the endpoint named it in the `h2` it sent on that channel (`sheetListed`, §P8).

Interface sections are §P1 to §P9 (the letters A to Z are taken by C3's, C4's and C5's documents). Decisions are N1 to N24 (the charter's are D-, C3's S, C4's T, C5's F, C2's U and K).

## Verification

- This document: the buildability review (the composite's Verification), once, and one narrow re-check of its repair. Both are done.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed before M2 starts and M2 before M3: each consumes the one before.
- The branch: doperpowers:review-code at **high** (the composite's Verification: it widens what crosses the endpoint). One landing, M1 to M3.
- M4 changes no shipped code unless the live run finds a defect; a fix it makes is reviewed at the rung its diff warrants, and at high if it touches `src/endpoint/` or `src/services/sheet/remote.ts`.

## Constraints on every milestone

**Binding inheritance.**

- The engine is unmodified (charter D-1). Nothing here touches it.
- The composite's §1: a sheet is read and written on another machine through that machine's endpoint and its spine's sheet service. No second reader of a record and no second path to the door (the parent's X5 and X2): every read here is the model `SheetService.read` verified, every write `SheetService.put`.
- The composite's §2, the resolver: every remote path places a session through it (§P4), each attention item included, and no path ranks a caller by another engine session's placement. Which record names a session id is part of standing: the resolver is evaluated again at every admission and every hand-over, on the binding as the index holds it in that step (N5); nothing read before a wait is the proof after it. A put the door already accepted is neither undone nor run again.
- The composite's §2, below the floor: nothing a caller can observe depends on a sheet it may not view, a list's other fields and whether a read failed included (N23).
- The composite's §2: a caller cannot choose `by`; the machine side stamps it from the claim.
- The composite's §4: no remote caller is sent the model. `sheet.read` is offered to none and answers a remote context nothing (N13).
- The composite's §3: a message whose shape changes for the capability changes only where both sides listed it; a device that did not list it is sent today's shapes, no terminal session's sheet item, and each MAWS-run session's sheet item only as the resolver admits it (N20).
- The phone's device class (`web-cards`) gains nothing: `WEB_CARDS`, `QUERYABLE_BY_WEB_CARDS` and `#asPending` in `src/endpoint/authorize.ts` are not edited, and a claim of that class is refused at the machine side too (N10). The app is not enabled early: it sends none of the sheet's names until C6.2 (N21). The seams the two later children need are listed in the last section.
- Nothing in use changes. With no device asking for the sheet, every existing suite's behaviour is the same. Each milestone's "Proves" says which suites show it, and which existing tests or test doubles it had to edit and why.

**The repository's rules** (`CLAUDE.md`).

- Gates run on GitHub Actions: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` is class 1a; an Electron e2e group is `--gates e2e:<group>`; a call naming no gates is refused. Nothing is installed, built or run on the authoring machine but one focused test file while iterating. M4's live steps run by hand on a Mac under the load rule.
- Light theme is the default; components use tokens only. The component changes (§P9) add no colour and no size of their own. Copy lives in `src/renderer/src/sheet/copy.ts` and follows the word cut's rules.
- **The wire takes additions only.** `classifyWireChange` (`src/shared/ipc/wire.ts`, held by `wire.test.ts`) calls a new command and a new optional field additive, and a changed union, pattern or bound of an existing shape breaking. So this child adds commands and optional fields and changes no existing schema: not `sheet.body`'s output, not `OpTargetSchema` (which is the engine host's too). `WIRE_MINOR` rises by one over whatever master holds at the merge, and the pinned `wire-manifest.json`, `wire-fingerprint.json` and `routes.json` are regenerated (`pnpm wire:manifest`; `routes.json` by its own test under `MAWS_ROUTES_WRITE=1`). All of this child's registry changes are in M1. C5's branch has taken the minor to 67 and is not on master: whichever of the two lands second merges master and moves its own rise.
- RL2's rules (`src/endpoint/capabilities.ts`): an addition to what crosses the channel is a capability in the endpoint's `h2` and moves `RL2_PROTOCOL.minor` (`apps/org-protocol/src/channel.ts`); a peer checks the capability, never the minor. This child's is in M3 (§P8).
- **Both repositories are public.** No file, test, fixture, document or commit message carries a path under a person's home, a machine's name or an account. Fixtures use invented names and text. The pinned set under `test/fixtures/sheet/set/` is never edited: a test that needs another record builds it in a temporary directory (`seedRecord`, `rewriteState` in `test/support/sheet-records.ts`).

**Files shared with the parent's C5** (branch `question-sheet-c5`, read at `51ad0d485`). C5 edits `src/services/sheet/service.ts`, `src/services/spine-root.ts`, `src/shared/sheet/model.ts`, `src/shared/sheet/read.ts`, `src/shared/ipc/wire.ts` and the three pinned wire files, and adds `src/services/sheet/owed.ts`. This child keeps its service code in a new file, `src/services/sheet/remote.ts`, and its shared code in a new file, `src/shared/sheet/view.ts`. In the shared files it changes only: in `service.ts`, the body of `registerSheet`; in `spine-root.ts`, the bindings made beside `sessionOf`, handed to the sheet's registration and exposed on the root, and one line in the attention service's registration; in `wire.ts`, the minor and its note. It does not edit `model.ts` or `read.ts`.

**Facts of the code at the pin.**

- **A request is decided by one function.** `Authorizer.authorize` (`src/endpoint/authorize.ts`) takes every `call`, `act`, `query` and `sub` through eight steps: the offer row (`OFFERS`, `offers.ts`), the grade, the class, the target and the caller's rank at the floor, the by-effect rule (`BY_EFFECT`, `by-effect.ts`), policy, the class's own rule, presence. A call's and an act's decision carries `stands()`, which says later, synchronously, whether the records, the head and the policy it read still stand; a query's and a `sub`'s carries none. `stands` reads again the standing of the target the decision captured, with the spawner it captured (`Reads.recordsMoved`, `recordOf`): it does not ask again which record names the session. The gate hands a call `again`, which decides it once more (`Granted`, `gate.ts`). `Authorizer.ranks` answers a member's `SessionRanks`: `holds(placement, grade)` and `current()`, both synchronous.
- **A target rule reads the session from the input.** `resolveTarget` (`targets.ts`) has eight rules (`TargetRule`, `offers.ts`). `session` places any id as lane A with no read. `appSessionId` (`laneB`) reads the index's record (`session.get`) and the engine host's live row. `each-session` places by the index's record alone (`placeRecorded`, `recordedPlacement`). `record` reads the index's record and then prefers the member RL10's join places the app session on (`placeRecord`, `members.recordMember`). The last two never wake the engine host.
- **A rank is read on sminos's record.** `Reads.record` and `SessionRanks.holds` both go through `recordOf` in `authorize.ts`: the source's record of the target, or, for a lane B target the source holds nothing of and whose app session was never handed off (`RecordSource.handedOff`), a record whose one owner is the spawner the index's record names (`launchedBy`). `Members.record` answers null when the member's lane is not the target's, and for a lane B target marks the app session handed off before it answers (`#placed`).
- **The index binds an engine session id to at most one record, and the binding moves.** `bindRow` (`src/services/index/sessions.ts`) refuses a second holder. At a `/clear` the app session's record takes the new id, and "the old transcript … stays in the index as a record of its own": discovery makes a fresh record, with a fresh app id and no `launchedBy`, for the old id. `getByEngineId` reads the one row. No wire command reads by engine id; the sheet service gets the join through its dependency `sessionOf` (`src/services/spine-root.ts`), which answers null while the index is unavailable. The spine tells a record's change as `session.changed`, coalesced per tick, and a removal as `session.removed` (`src/services/index/source.ts`): an event heard is a hint that a binding moved, never proof that it did not.
- **The index is in the endpoint's process while the spine is loaded, and can be read synchronously there.** `mawsd` composes the spine in its own process (`src/mawsd/spine-seam.ts`): `root()` answers the loaded root at once, null while the spine is cold, loading, releasing, refused or yielded to an older app, and `ensure` loads it. The endpoint's seam already reads it so: `spineChannel` (`src/mawsd/endpoint-seam.ts`) calls `spine.root()` and records in the same step, and the index's declared projects reach the endpoint as a synchronous source `mawsd` hands it (`spineProjects`, `src/mawsd/projects-seam.ts`; `EndpointOptions.projectsSource`). `getByEngineId` is one synchronous read of the index's database. Any dispatch of a spine command loads a cold spine.
- **A machine act ends in the spine's ledger.** `Actions.#execute` (`actions.ts`) sends a `machine` row's act as `machine.op {opId, opCreated, claim: {member, device, fingerprint, target?}, name, input, action?}`; only an artifact act sends a `target`. It awaits the answer and sends `done` if the channel is open, with no check of the caller's standing then. `machineOps().op` (`src/services/machine-ops.ts`) stores the claim's `target`, else the input's `appSessionId`, else null; a known `opId` with the same member and fingerprint answers what the ledger holds and runs nothing (`OpLedger.begin`, `src/shared/host/op-ledger.ts`; the fingerprint leaves out what a reseal changes, `actionFingerprint`); the handler gets the claim as `HandlerContext.op` (`HandlerOp`, `src/shared/ipc/client.ts`). A query reads the stored target back (`Queries.#ledger`, `queries.ts`), is authorized over it (`Authorizer.#query`: the stored member, still holding `view`), and `Queries.route` sends the answer in a later continuation.
- **A handler knows a request came through the endpoint.** `mawsd`'s services front sets `HandlerContext.remote` for the endpoint's dispatch alone, never from a request's args (`src/mawsd/front.ts`). The endpoint and the spine are one build in one process (`actions.ts`, its note on P5 O7 M4), so a field the endpoint adds to `machine.op` is one the spine reads.
- **The sheet service** (`createSheetService`, `src/services/sheet/service.ts`): `read` verifies and answers the model, and starts locating the door, behind its answer, when something is answerable; `put` refuses more than `SEND_MAX_LINES` (50) or a line `lineError` refuses, then runs the door under one budget; `body` resolves a reference, an upload or a text file against the record (`files.ts`: at most 16 MiB, `gone` otherwise); `list` answers every record's summary. `registerSheet` stamps `by: 'maws'` on every line whoever called. An announcement goes on every move of a record's mark (`seq`, the inbox's length, the count of queued lines) and of its join to the index, and, for every record held, at a move of the door's state (`announceDoor`): so `seq` alone does not name a state of the model, and the door's state is the machine's, moved by a read of any answerable sheet.
- **What a model holds.** `modelOf` (`src/shared/sheet/read.ts`): `open` in the record's order with `queued` on each, `hidden`, `pending`, `sent` (every key with a verdict, for the record's life, then the queued lines in inbox order) and `closed` (every closed question, for the record's life). A pending outcome's strings are each cut (`bounded`), their number is not; an open question's are not cut at all, and an imported one has no bound.
- **What the components do with a model.** `reconcile` (`src/renderer/src/sheet/memory.ts`) keeps a draft while its question is listed and drops it when it is not. `sendOf` (`src/shared/sheet/words.ts`) builds one Send from every confirmed draft with an answer: it checks the draft's revision and a conflict with the queued answer, nothing else.
- **A call's result is bounded once.** `Calls.execute` (`calls.ts`) answers `too-large` when the encoded output passes `MESSAGE_MAX_BYTES - 1024` (4 MiB less 1 KiB), and takes a result given as a function in the step it sends.
- **A subscription's message is handed over by the stream window, synchronously where there is room.** `Subscription.ev` and `snap` queue (`subscriptions.ts`); `StreamWindow.ready` pumps in the same step (`stream-window.ts`): it calls `Subscription.next`, which answers nothing while the subscription is held (`hold`) or out of credit, ends the stream `behind` when the head message's `stands` predicate is false, and otherwise gives the message to `RemoteChannel.transmit`. So `unhold()` and `credit()` each hand over, inside the call, what credit and the window allow. When a transmission finishes the window pumps again, so a queued message can be taken at any later moment, with only its synchronous predicate asked. `ev` takes a `stands` predicate; `snap` takes none.
- **The attention feed** (`AttentionFeeds`, `attention-feed.ts`) reads `attention.list`, keeps each app session's items, places each app session by `placeRecorded`, and queues one output at a time so that nothing leaves under rights that moved. It sends `{appSessionId, items}` and drops the local event's `silent` (`attention.changed`, `src/shared/ipc/schema/attention.ts`). The attention service keeps what is silent for its life (`restoredIds`, `silentOf`, `src/services/attention/service.ts`). The `attention.list` call reads the items and then awaits the placements of their app sessions (`Calls.#eachSession`).
- **A sheet item is ranked on its app session today.** `feedSheetItems` (`src/services/sheet/attention.ts`) lists a record's items under the app session the index joins it to, a terminal session's too. Both cuts place that app session as lane B. sminos's record of a terminal session is lane A, so nobody views its items; and a MAWS-run session's item, listed a moment before its app session moved to another engine session, is ranked on the session it moved to.
- **What main reads and sends.** `remote-attention.ts` (`src/main/lane-b/`) reads a snapshot only as an array and each change through the `attention.changed` schema. `DEVICE_CAPABILITIES` (`src/main/machines/remote/capabilities.ts`) is what the app lists. `dispatchOverLink` (`dispatch.ts`) sends only a command graded plainly `list` or `view`. `test/lane-b/offer-coverage.test.ts` requires every offered act of a registry command to be handled by the app's lane B adapter and every offered call it does not handle to be graded plainly.
- **A feed is a name in three places.** `MACHINE_FEEDS` in `apps/org-protocol/src/messages.ts` (an endpoint that does not know a feed's name reads the `sub` as malformed and closes the channel), `OFFERS.feeds`, and `PlaneFeeds.open` (`plane-feeds.ts`), which hands every machine feed it does not name to the attention feed. A machine feed is admitted at `list` for any member and refused to a `web-cards` device (`Authorizer.#sub`). A channel copies what its device listed (`RemoteChannel.capabilities`, `channels.ts`); the endpoint's switch for a scene with an older endpoint (`MAWS_E2E_ENDPOINT_WITHOUT`, `endpoint.ts`) takes a name out of its `h2` and changes nothing else.
- **The suites' harness.** `test/endpoint/grades.test.ts` starts an enrolled endpoint over `fakeServices` and dials it with test devices; its record source is a fake handed in as `EndpointOptions.authorization.records`, which replaces RL10's members for the authorizer. It holds a section, "the sheet, refused to every remote caller until C6", and `test/endpoint/by-effect.test.ts` pins the five `NO_RULE` rows: both are C3's markers for this child to replace. `attention-feed.test.ts` runs the feed on a channel stand-in that has no `capabilities` field and a machine that answers `attention.list` and `session.get` alone.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section.

**The resolver and who may**

- **N1 · The resolver is a target rule, `sheet`, and one pure function under it** (§P4). The rule sits among `resolveTarget`'s rules so the eight steps run unchanged over its answer; the function, `sheetPlacement`, is what every other path calls, so no two can differ. It lives in `src/endpoint/targets.ts` beside the rules it replaces for the sheet.
- **N2 · A session's kind is sminos's word, read from the record source in the step it is needed.** A session is a terminal session exactly when the source holds a lane A record for its id (`records.record({lane: 'A', session})`). Anything else takes the MAWS-run path, where a rank exists only through a lane B record or the spawner's bridge. No new interface on `Members`: a suite's fake source governs the resolver as it governs every decision. The index cannot say the kind: it holds a record for both, and a stopped session's holder is `none` for both.
- **N3 · The index says which app session names the id now, and the endpoint reads that in two ways from one place in the spine** (§P2, §P3). `sheet.session`, a new spine read, answers one session's binding for a decision, loads a cold spine on its way, and fails while the index is unavailable. And the same bindings are handed to the endpoint as a synchronous source, as the index's projects are, for every admission and hand-over (N5). The alternatives lost: `session.list` reads every record for one id; `sheet.list`'s summary carries the app session and not the spawner; RL10's join (`Members.appSessionId`) holds nothing before hand-off, which is when the spawner's bridge needs it. Neither read touches the engine host, so a sheet read never wakes a parked one. An index that cannot answer is `unavailable` to the caller, never "no record names it".
- **N4 · The index is asked the same way for every request of the sheet, whatever it names.** A terminal session needs no binding, and a list with nothing to cut needs none, but a read made for some requests and not others would tell a caller below the floor, by time or by an outage's refusal, what kind an id is or whether a sheet it cannot view exists (the rule `targets.ts` states for `laneB`). So every decision asks `sheet.session`, a list asks it with no session, and every standing check asks whether the bindings are ready before it reads any.
- **N5 · The binding is part of standing, read synchronously in the step of the hand-over.** A decision's `stands` proves less than it seems: it reads again the record of the target it captured and never asks whether that target still is the session. Two things move under it with the caller's shares unchanged: the app session rebinds while the spawner's bridge stands on the captured app session, and a terminal session's record arrives for an id that was placed as MAWS-run. So every admission and every publication takes the standing check (§P4), and the check holds nothing across a wait: in the one synchronous step in which the message is handed over it reads the binding from the index, the kind from the record source and the rank from the member's ranks, each as it is then. That is possible because the index is in the endpoint's process while the spine is loaded; the check's preparation makes sure it is loaded, and where it is not in that step (released meanwhile, or yielded to an older app) the answer is `unavailable`. A read of the binding through `sheet.session` just before the hand-over was weighed and lost: it leaves a turn between the index's answer and the hand-over, and a message that then waits for the carrier's room or for another batch of a list would go under a binding read before the wait. `session.changed` is used only as a hint to look sooner.
- **N6 · The grades.** The view, a lookup and a body take `view`; a put takes `converse` whatever its lines say (the composite's §3). `sheet.view` and `sheet.lookup` are graded by effect with a rule, as `sheet.body` and `sheet.put` are, and not plainly `view`: `dispatchOverLink` sends a plainly graded command over any link, and the app must ask an endpoint for nothing of the sheet until C6.2's adapter checks the capability first.
- **N7 · A put asks no step-up beyond what its grade asks.** `stepUpRequired` (`step-up.ts`) asks none of a native device for a `converse` act, which is what `sminos.answer` gets today; nothing is added to it.

**The act**

- **N8 · A sheet act's session rides in the claim as its own optional field, and the machine side makes the stored target from it.** `claim.sheet` is the engine session id the endpoint resolved; `machineOps().op` stores `sheet:<that id>` as the operation's target, which the ledger and `machine.opQuery` already carry as a plain string. An optional field is an addition to the wire; widening `OpTargetSchema`'s pattern would be a breaking change to a shape the engine host shares. The target is the engine session id and not the app session's, so a later query is ranked on that engine session's own record. Its cost: after a `/clear` the old id may place nowhere, and a query of an act on it is refused `grade`.
- **N9 · The device class rides in the claim, for every machine act.** `claim.clientClass` is the channel's class as the handshake verified it. `machine.op` hands it to the handler (`HandlerOp.clientClass`) and does not store it: a replayed operation runs nothing, and a query is ranked by the asking channel's own class. One rule for every row, so C6.3 changes nothing here.
- **N10 · `by` is `maws` for a native device and `desk` for the phone's class (`byOf`), and a claim that is not a native device's is refused before the door** (`admitPut`). A remote put with no claim is refused: only a claimed act writes. The refusal of the phone's class at the machine side is the seam C6.3 fills with its own check; until then it fails closed beside the endpoint's own `class` refusal.
- **N11 · `sheet.upload` is not offered** (the composite's §3, as recommended to the owner). Its row keeps `NO_RULE`. Were the owner to ask for it, it is a further milestone of this document, not a change to M1 to M3.
- **N22 · A `done` and a query's reply are publications, each with its own check of `view`.** The door's answer names keys and verdicts of the sheet, so it goes only to a caller who views the session in the step it is handed over. A caller who was moved down to `view` while the door ran still gets it; one below `view` gets `done` with the outcome `{state: 'unknown', reason: 'grade'}`, which says nothing of the sheet and does not say the put was refused, since it was not: the door ran once and is not run again, and a query of the operation is refused `grade` like any query by a caller who lost the session. A query's reply is checked the same way, in the step it is sent, after its decision.

**The view and size**

- **N12 · The view is a new command, `sheet.view`, and its lookups another, `sheet.lookup`.** A form of `sheet.read`'s input would make every local reader parse a union for a shape it never asks for, and would leave the command that answers the whole model one input field away from a remote caller. `sheet.read` keeps one meaning and no offer row.
- **N13 · `sheet.read` and `sheet.upload` answer a remote context nothing.** The absence of a row is the rule; this is the second lock on the composite's binding sentence, at the boundary where C4's page server also calls, and a test asks both with `remote: true`.
- **N14 · A view is the model without its history, as items in one order, cut by encoded size** (§P1). Pending outcomes, then hidden questions, then queued lines, then open questions, each collection in the model's order. A page holds at most `SHEET_VIEW_PAGE_BYTES` (512 KiB) of items: well inside the channel's 4 MiB, and inside the 1 MiB of credit the phone's cards subscription gives, so C6.3 can send the same pages. A real sheet is one page.
- **N15 · A cut is named by a digest of its items, not by `seq`.** A queued line, a retraction and a reference's `changed` move the view without moving `seq`. Each page says its cut and how many pages the cut has; a surface holds a view only when it holds every page of one cut, and reads again from page 0 when a page names another.
- **N16 · A stub is its own kind of item, drawn as a card, and never sent.** An open question or a pending outcome whose item is too large for a page is sent as a stub item: the item's discriminant says so, and no field of a record is used as the mark. A surface gets, beside the model, the set of question ids and outcome keys that are stubs, and hands it to the components: the question's or the outcome's card draws its header and "Too large to show on this device." in its place among the cards, with no control. A question can become a stub at an unchanged revision (a queued answer's text is part of its item), while it holds a confirmed draft: the draft is kept, as for any listed question, and a Send leaves it out and does not count it, so sending another card never sends an answer to a question the person cannot see. Its answer is given in the session's terminal (`sminos sheet`).
- **N17 · A body is judged at the endpoint, and the too-large answer is the remote result's, not the service's.** `Calls` already measures every result against the channel's bound; for `sheet.body` it answers `{kind: 'too-large'}` in place of the error. The registry's `sheet.body` output is not changed: the shape a remote surface reads is `RemoteSheetBody`, the local shape and that one variant, defined beside the view, and the components' host is typed to return it (Y2 is what a remote host hands the viewer). The service does not learn the channel's size, and C4's page server, which calls the service in process, never meets the answer.
- **N18 · A remote list and the feed's snapshot hold only sheets with something on them** (an open, queued, pending or hidden count above zero, or unreadable). A record is never removed while its session lives, so the whole list grows with a machine's age, and nothing draws a drained sheet. A sheet that drains is still told once, as a change.
- **N24 · Every bounded read gets past one oversized entry.** A view sends a stub and goes on (N16). A lookup answers a named key or id whose entry is too large for it as too large, in the answer, and never as "ask again": asking again would meet the same entry.

**The feeds, the capability and older peers**

- **N19 · The app does not list `rl2.sheet` in this child.** The endpoint lists it from M3. A device that lists it is sent the attention feed's snapshot in a new shape (§P7), which main cannot read until C6.2 writes its reader; so `DEVICE_CAPABILITIES` gains the name in C6.2, with that reader. Until then only test devices list it. What this child gives the device's side is the one predicate C6.2's adapter will ask before it sends anything of the sheet (`sheetOffered`, §P8).
- **N20 · What changes for a capability changes only where both sides listed it; what was wrong changes for everyone.** Where both sides listed `rl2.sheet` (`sheetListed`): the `sheet` feed is served, the attention feed's bodies carry silence in their new shape, and a terminal session's sheet items are sent. For any other channel the attention feed keeps today's shapes and sends no terminal session's sheet item, so today's app is shown no row it cannot open. But every sheet item sent to anyone, a MAWS-run session's to an older app included, is admitted by the resolver on the item's own engine session, in place of today's ranking by its app session, which can have moved on. In a scene where nothing rebinds the two give the same items, and that is what is compared with master. The standing check says which kind of session it admitted, so the two cuts differ by one test in the same step and not by a second check. An endpoint whose `rl2.sheet` is withheld (the older-endpoint switch) offers none of the sheet's rows and not the feed.
- **N21 · The five offered names are the endpoint's alone until C6.2.** The offer-coverage suite holds every offered name to the app's adapter or to a plain grade, and the sheet's names meet neither on purpose (N6). They are listed once, as `SHEET_ENDPOINT_ONLY` in `src/endpoint/offers.ts`, which the suite exempts from those two cases and holds to a third: the app sends none of them, whatever the peer listed. C6.2 empties the list as its adapter takes each name.
- **N23 · Below the floor, nothing depends on a sheet the caller may not view.** Four places were found and are closed by rule. The door's state is the machine's, moved by a read of any answerable sheet: a remote list always answers the neutral door `{known: false}`, and so does a view of a sheet with nothing answerable on it or of no sheet; a caller reads the door only from the view of a sheet it views that can be answered, whose own read would have moved it. The index is asked the same way whatever the request names (N4), so an outage refuses an empty list as it refuses a full one. And a feed: an announcement that leaves a summary as the device holds it is sent only for a sheet with something answerable on it, since for any other it can only be the door's; and bindings that cannot be read for a session the device was given nothing of end nothing and are read again later, so an outage shows a subscriber nothing about sheets it does not hold.

## Interfaces and Dependencies

Each section names the milestone that builds it. A later milestone consumes a name only from an earlier one.

### §P1 · The view, in `src/shared/sheet/view.ts` (M1)

Pure: no Node builtin, no DOM (as `read.ts`). Sizes are UTF-8 bytes of `JSON.stringify`, measured with `TextEncoder`.

    export const SHEET_VIEW_PAGE_BYTES = 512 * 1024;   // the most a page's items encode to
    export const SHEET_LOOKUP_MAX = 200;                // the most keys, and the most ids, one lookup names
    export const SHEET_LOOKUP_ENTRY_BYTES = 4096;       // an entry of a lookup's answer over this is answered as too large

    export type SheetViewItem =
      | { part: 'pending'; outcome: SheetOutcome }
      | { part: 'hidden'; hidden: { id: string; key: string } }
      | { part: 'sent'; sent: SheetSent }               // a queued line: an entry of the model's `sent` whose state is `queued`
      | { part: 'open'; question: SheetQuestion }       // with `queued` on it where the model has it
      | { part: 'stub'; of: 'open'; id: string; revision: number; handle: string; header?: string; asker: SheetAsker; askedAt: string; callId: string; multiSelect: boolean }
      | { part: 'stub'; of: 'pending'; key: string; id: string; revision: number; kind: 'answer' | 'dismiss'; by: SheetBy; at: string; acceptedAt: string; batch?: string; recipient: 'main' | { agentId: string }; taken: boolean; acrossStop: boolean; header?: string; asker: SheetAsker; askedAt: string; multiSelect: boolean };

    export function viewItems(model: SheetModel): SheetViewItem[];
    export function cutPages(items: readonly SheetViewItem[], pageBytes?: number): SheetViewItem[][];

    export interface SheetViewPage {
      v: 1; session: string;
      exists: boolean;        // false: no readable sheet for this session; then seq is 0, items is empty, pages is 1
      seq: number;            // the model's, for a reader's log; never the cut's identity (N15)
      cut: string;            // 32 hex characters: the first 16 bytes of SHA-256 over JSON.stringify(cutPages(viewItems(model)))
      page: number;           // from 0
      pages: number;          // of this cut, at least 1
      items: SheetViewItem[];
      door: DoorState;
    }

    export interface SheetViewWhole { session: string; exists: boolean; seq: number; cut: string; items: SheetViewItem[]; door: DoorState }
    export type HeldPages = { cut: string; pages: number; got: Map<number, SheetViewItem[]>; first: SheetViewPage } | null;
    export function takePage(held: HeldPages, page: SheetViewPage): { held: HeldPages; whole: SheetViewWhole | null };

    export interface SheetTooLarge { questions: ReadonlySet<string>; outcomes: ReadonlySet<string> }   // question ids; outcome keys
    export interface SheetLookup { seq: number; sent: SheetSent[]; closed: Record<string, SheetClosed>; tooLarge: { keys: string[]; ids: string[] } }
    export function modelOfView(whole: SheetViewWhole, known?: Pick<SheetLookup, 'sent' | 'closed'>): { model: SheetModel; tooLarge: SheetTooLarge } | null;

    export type RemoteSheetBody = SheetBody | { kind: 'too-large' };   // what a remote host hands the reference viewer (Y2)

- `viewItems` gives, in this order: every entry of `model.pending`; every entry of `model.hidden`; every entry of `model.sent` whose `state` is `queued`; every entry of `model.open`. Nothing of `model.closed` and no `sent` entry with a verdict.
- `cutPages` fills a page greedily and never splits an item. An item whose own encoding is over `pageBytes - 4096` is replaced by its stub before it is placed. A stub's strings are cut so that it is under 4 KiB by construction: `header` to 60 code points, an agent asker's name to 200, `callId` to 256. It answers at least one page, empty for no items.
- `takePage` is how a surface holds pages (the composite's "a part of a view must never be handed to them as the whole"). A page of the held cut takes its number's place (a page read again replaces the one held, so the door's state is the latest read); a page of another cut starts a new holding when it is page 0 and is dropped otherwise. `whole` is non-null exactly when, after the page is taken, every page of its cut is held; its `door`, `seq` and `exists` are page 0's. A caller that gets `whole: null` keeps the model it shows.
- `modelOfView` answers null where `exists` is false. Else `model` is a `SheetModel` the components and `reconcile` take: `open` from the `open` items and the `open` stubs in their order, `hidden`, `pending` from the `pending` items and the `pending` stubs in their order, `sent` as `known.sent` followed by the view's queued entries, `closed` as `known.closed` or `{}`. A stub stands in the model as a question or an outcome that its schema takes: its own id, revision and the small fields the stub carries (an outcome's `recipient`, `taken`, `acrossStop` and its question's `multiSelect` and `askedAt` among them), and empty values for what was left out (`question: ''`, `options: []`, `references: []`; for an answer `picks: []`, `text: ''`, `images: []`, `places: []`); `tooLarge` names every one of them, and is the only thing that says which they are.

The schemas of these shapes for the wire and for a remote host are in `view.ts` too (`SheetViewItemSchema`, `SheetViewPageSchema`, `SheetLookupSchema`, `RemoteSheetBodySchema`): a strict object around each record-sourced shape, which stays loose. `RemoteSheetBodySchema` is no registry schema: it is what C6.2's adapter and C6.3's host parse a remote body with.

`sendOf` (`src/shared/sheet/words.ts`) gains a last parameter, `skip: ReadonlySet<string> = new Set()`: a question whose id is in it gives no line, is not among `ids` and is not counted in `left`. A surface passes `tooLarge.questions`.

**C6.3's seam.** The phone's part is `cutPages` over `viewItems` with each pending outcome's item mapped first (its receipt in place of its text). The two functions are separate for that.

### §P2 · The wire (M1)

Additions only. `src/shared/ipc/schema/sheet.ts`, its names (`names/sheet.ts`) and grades (`grades/sheet.ts`):

    sheet.view     { session, page?: int ≥ 0 }                                 → SheetViewPage
    sheet.lookup   { session, keys?: Key[] ≤ 200, ids?: QuestionId[] ≤ 200 }   → SheetLookup
    sheet.session  { session?: SheetSessionId }                                 → { placement: { appSessionId, launchedBy?: { member } } | null }

`sheet.view` and `sheet.lookup` are graded `{ floor: 'view', byEffect: true }` (N6). `sheet.session` is graded `internal` and joins the main-only names (`MAIN_ONLY_COMMANDS`, `src/shared/ipc/names.ts`; `grades.test.ts` holds that set exactly): only the endpoint asks it, as it asks `machine.op`. It answers the named session's binding, null where no record names it or no session is named; and it fails, as a command fails, while the index is unavailable, whether or not a session is named. Every `owner` is `'machine'`. No existing command's schema changes: `sheet.body` answers `SheetBody` as before.

`src/shared/ipc/schema/attention.ts`: `attention.snapshot { } → { items: AttentionItem[]; silent: AttentionId[] }`, graded `internal`, main-only: the items `attention.list` answers and, of them, the ids the service holds silent.

`src/shared/ipc/schema/machine.ts`: `MachineOpInputSchema`'s `claim` gains two optional fields, `clientClass: z.enum(['native-mac', 'web-cards'])` and `sheet: SheetSessionIdSchema`. `OpTargetSchema` and `ClaimedOpInputSchema` (which `pty.op` keeps) are untouched. `HandlerOp` (`src/shared/ipc/client.ts`) gains `readonly clientClass?: 'native-mac' | 'web-cards'`. A test in `test/endpoint` holds the literal pair equal to org-protocol's `DeviceClass`, which `src/shared` does not import.

`WIRE_MINOR` rises by one, its note naming: the sheet's `view`, `lookup` and `session`, `attention.snapshot`, and `machine.op`'s claim's `clientClass` and `sheet`.

### §P3 · The service's remote side, `src/services/sheet/remote.ts` (M1)

    export const byOf = (clientClass: 'native-mac' | 'web-cards'): 'maws' | 'desk' => (clientClass === 'web-cards' ? 'desk' : 'maws');
    export function admitPut(clientClass: 'native-mac' | 'web-cards' | undefined, session: string, lines: readonly SheetLine[]): SheetPutResult | null;
    export function viewPage(service: Pick<SheetService, 'read' | 'door'>, session: string, page: number): Promise<SheetViewPage>;
    export function lookup(service: Pick<SheetService, 'read'>, session: string, keys: readonly string[], ids: readonly string[]): Promise<SheetLookup>;
    /** The index's bindings, read synchronously: `ready` false while the index is unavailable; `of` asked only while ready. */
    export interface SheetBindings { ready(): boolean; of(session: string): { appSessionId: string; launchedBy: string | null } | null }
    export function registerSheetRemote(service: SheetService, register: Register, deps: { bindings: SheetBindings }): void;

- `viewPage` reads through `service.read` (so the door is located as a local read locates it), cuts with `viewItems` and `cutPages`, and computes `cut` with `node:crypto`. A null model answers `exists: false`. A `page` at or past the cut's `pages` answers that page number with no items and the current `cut` and `pages`: the caller, holding another cut, starts again. `door` is `service.door()` where the model has an open or a hidden question (what `service.read` locates the door for), and the neutral `{ known: false }` otherwise, for no sheet too (N23); a door's `reason` is one of `locate.ts`'s six fixed sentences, none of which holds a path.
- `lookup` reads through `service.read` and answers, of the model's `sent`, the entries whose key is named (a queued one too), and of its `closed`, the entries whose id is named. An entry whose encoding is over `SHEET_LOOKUP_ENTRY_BYTES` is not sent: its key or id is in `tooLarge`, which is a final answer for that name. A name the record does not know is in none of the three. So an answer is at most 400 entries of 4 KiB and always whole. A null model answers `seq: 0` and nothing.
- `admitPut` answers null (admitted) for `'native-mac'` and, for anything else, `{ ok: false, why: 'refused', message: 'This device cannot write to a sheet.' }`. It is called before `service.put`, so before the door. **C6.3's seam:** its `web-cards` branch becomes the check of Y4; `session` and `lines` are passed for that and unused here.
- `registerSheetRemote` registers `sheet.view`, `sheet.lookup` and `sheet.session`. `sheet.session`'s handler asks `deps.bindings.ready()` first, before it looks at its input, and fails where it is false; then it answers `deps.bindings.of(session)` for a named session and null for none.

`registerSheet` in `service.ts` changes in three handlers, each reading its `HandlerContext`:

| command | a local caller (`context.remote` absent) | a remote context |
|---|---|---|
| `sheet.put` | every line stamped `by: 'maws'`, as today | no `context.op`: `{ok: false, why: 'refused', message: 'A remote put is a claimed act.'}`. Else `admitPut(op.clientClass, …)`; refused, that answer; admitted, every line stamped `byOf(op.clientClass)` and passed to `service.put` |
| `sheet.read` | as today | `{ model: null, door: { known: false } }` (N13) |
| `sheet.upload` | as today | `{ ok: false, why: 'This device cannot add an image to a sheet.' }` (N13) |

`sheet.body` and `sheet.list` are unchanged in the service.

`machineOps().op` (`src/services/machine-ops.ts`) takes `clientClass` and `sheet` off the claim before the ledger's `begin`, as it takes `target`; the stored target is the claim's `target`, else `'sheet:' + claim.sheet`, else the input's `appSessionId`, else null; `clientClass` goes into the `HandlerOp` and into nothing kept.

`spine-root.ts` makes the one `SheetBindings` over the index, beside `sessionOf` (`ready`: `index.unavailable === null`; `of`: `index.sessions.getByEngineId`, `launchedBy` the record's `launchedBy.member` or null), hands it to `registerSheetRemote`, and exposes the same object as `SpineRoot.sheetBindings` (absent in a run refused the spine), which M2's seam reads. The attention service registers `attention.snapshot` beside `attention.list`: `{ items, silent: silentOf(items) }` over the same list.

### §P4 · The resolver and the standing check (M2)

In `src/endpoint/targets.ts`:

    /** The index's binding of an engine session id: the app session whose record names it now and that record's spawner; null: no record names it. */
    export type SheetIndexed = { appSessionId: string; launchedBy?: Spawner } | null;
    /** The bindings as the endpoint reads them in a hand-over's step. `ready` false: they cannot be read now (the spine is not loaded in this process, or its index is unavailable). `of` is asked only while ready. */
    export interface SheetBindingSource { ready(): boolean; of(session: string): SheetIndexed }
    export class SheetUnavailable extends Error {}
    /** `sheet.session` for one session, or for none: the binding the spine answers (null for none). It loads a cold spine. Throws SheetUnavailable when the spine or its index cannot answer. */
    export function askSheetSession(session: string | undefined, dispatch: EndpointServices['dispatch']): Promise<SheetIndexed>;
    /** The resolver's answer: the target a rank is read on, or null (nobody holds a rank). */
    export type SheetPlacement = { target: SessionTarget; launchedBy?: Spawner } | null;
    export function sheetPlacement(session: string, indexed: SheetIndexed, records: Pick<RecordSource, 'record'>): SheetPlacement;

`sheetPlacement` is the whole rule, synchronous over the binding it is given and the record source as it is when called:

1. `session` is not an engine session id in the sheet's form (`isSheetSession`): null.
2. `records.record({ lane: 'A', session })` is not null: `{ target: { lane: 'A', session } }`. A terminal session, ranked on its own record, as the `session` rule ranks it.
3. `indexed` is null: null. No record names this engine session now.
4. Else `{ target: { lane: 'B', session, appSessionId: indexed.appSessionId }, launchedBy }`: a MAWS-run session, ranked as the `appSessionId` rule ranks it once placed (`recordOf`: sminos's record of this engine session, the hand-off mark of this app session, the spawner before hand-off).

What the rule gives, case by case (each a test of M2):

| the id | sminos's record | the index | placed | who holds it |
|---|---|---|---|---|
| a terminal session's | lane A | (any) | lane A | by its record |
| a terminal session's, in a project the endpoint does not relay | none | its discovered record, no spawner | lane B, no record | nobody (`grade`) |
| a MAWS-run session's | lane B | the app session that runs it | lane B | by its record |
| a MAWS-run session's, spawned from another machine, before sminos's record arrives | none | that app session, with its spawner | lane B | the spawner alone, until the app session is handed off; then by the record, and a missing record is nobody's |
| one an app session named before a `/clear`, the index holding no record of the old transcript | (any lane B) | none | none | nobody (`grade`) |
| the same, once the index has discovered the old transcript as a record of its own | lane B, if sminos still holds it | that fresh record, no spawner | lane B, on the old engine session and the fresh app session | whoever sminos's record of the old engine session names; never by the record of the engine session the first app session runs now |
| not an engine session id, or one nothing knows | none | none | none | nobody (`grade`) |
| any id, the bindings not readable | (any) | not ready | not placed | nobody is told anything: `unavailable` |

**The decision.** `TargetRule` gains `'sheet'`, and `Placing` gains `records?: Pick<RecordSource, 'record'>` (set by `Reads.placing` from the authorizer's source). `resolveTarget('sheet', …)` reads the input's `session`; an input with none, or one that is not a sheet session id, is `no-target`; an act whose `action.session` is present and differs, or that carries a `context` or a `requestDigest`, is `malformed` (the machine's ledger claims no launch, as for the `record` rule); then it asks `askSheetSession(session)`, for every id (N4): `SheetUnavailable` is `unavailable`, logged; a null placement is `unknown`, which authorization answers `grade` as for any session nobody can be told of; else `{ kind: 'session', target, launchedBy }`. `SessionRanks.holds` takes a `SheetPlacement` as it takes a `Placement` and a `LaneASession`; a null one holds nothing. A decision is where the eight steps run; it is never the proof at a hand-over.

**The bindings in the endpoint's process.** `EndpointOptions` gains `sheetBindings?: SheetBindingSource`. `mawsd` hands it in from a new `src/mawsd/sheet-seam.ts`, written as `projects-seam.ts` is: `ready()` is true where `spine.root()` is not null, its `sheetBindings` exists and that is ready; `of` reads the root's. A module made without it (a suite that gives none) has bindings that are never ready, so every sheet request that reaches a hand-over answers `unavailable`; a decision still asks `sheet.session` as the machine answers it, so an id it places nowhere is `grade` there. Production always hands the seam in; the suites of this child give a table of their own.

**The standing check**, in `src/endpoint/sheet-standing.ts`:

    export type SheetVerdict = { is: 'holds'; lane: 'A' | 'B' } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
    export type SheetStanding = (session: string, grade: SessionRank) => SheetVerdict;
    export type SheetStandingContext = { ranks(member: string): Promise<SessionRanks>; dispatch: EndpointServices['dispatch']; bindings: SheetBindingSource; records: Pick<RecordSource, 'record'> };
    /** Reads the member's ranks, then asks `sheet.session` with no session, which loads a cold spine and fails for an unavailable index. Throws SheetUnavailable. */
    export function prepareSheetStanding(member: string, ctx: SheetStandingContext): Promise<SheetStanding>;

The step it answers is synchronous and captures nothing but the member's ranks, which say themselves when they are stale. Called, it reads in this order, each as it is in that moment: the ranks no longer current (`ranks.current()`), `moved`; the bindings not ready (`bindings.ready()`), `unavailable`, asked before any session is looked at, so alike for every session and for none; then `sheetPlacement(session, bindings.of(session), records)` and `ranks.holds(placement, grade)`: `holds`, with the placement's lane, or `lost`. It may be called any number of times and at any later moment, and each call is a fresh evaluation; that is what lets a message that waits carry it.

How it is used is one rule, in every place of §P5 to §P7:

1. The step is called in the same synchronous step as the hand-over or the admission it is for: for a call, inside the function `Calls.execute` runs as it sends; for an act, a `done` and a `queried`, immediately before `channel.send`; for a feed's message, as the predicate the stream window asks in the step it takes the message (§P6).
2. `holds`: the message goes (where a path admits one kind only, it also reads `lane`). `lost`: the caller is told what it is told of a session it holds nothing on, and nothing of the result. `moved`: the check is prepared again and the step called again, once; `moved` again is `unavailable`. `unavailable`, and `SheetUnavailable` from a preparation: `unavailable`.
3. A path that names several sessions (a list, a snapshot) calls the step for each in the one step it sends, so all are judged at one moment; no binding is read in batches or ahead.

The decision's own `stands` is still asked where the code asks it today (an act's admission: the head, the policy, the device), beside the standing check and never in its place.

### §P5 · The rows, the calls, the act and its query (M2)

`OFFERS.commands` (`offers.ts`), with a `sheet` helper beside `laneA` and `laneB`, and beside them:

    /** N21: the sheet's names this build offers and its own app does not send yet. C6.2 removes each as its adapter takes it. */
    export const SHEET_ENDPOINT_ONLY: readonly string[] = ['sheet.view', 'sheet.lookup', 'sheet.body', 'sheet.put', 'sheet.list'];

| name | row | by-effect rule | answered by |
|---|---|---|---|
| `sheet.view` | `{ kind: 'call', executor: 'machine', target: 'sheet' }` | `() => 'view'` | `Calls.#sheet` |
| `sheet.lookup` | the same | `() => 'view'` | `Calls.#sheet` |
| `sheet.body` | the same | `() => 'view'` | `Calls.#sheet`, with N17 |
| `sheet.put` | `{ kind: 'act', executor: 'machine', target: 'sheet' }` | `() => 'converse'` | `machine.op` |
| `sheet.list` | `{ kind: 'call', executor: 'machine', target: 'each-session', grade: 'list' }` | stays `NO_RULE`, unread: the row carries its grade | `Calls.#sheetList` |
| `sheet.read`, `sheet.upload` | none | stay `NO_RULE` | nobody |

An endpoint whose `rl2.sheet` is withheld builds its authorizer, its calls and its acts over the table without these five rows and without the `sheet` feed (`endpoint.ts`; N20), so each is `not-offered` there.

What each caller is answered:

| request | caller | answer |
|---|---|---|
| view, lookup, body | holds `view` or more on the session, at the decision and at the hand-over | the result |
| view, lookup, body | holds `list` or nothing, or the id places nowhere, at either | `grade` |
| any of the five | anyone, the index unable to answer | `unavailable` |
| `sheet.put` as an act | holds `converse` or more at the decision and at admission | `ack accepted`, then `done` (N22) |
| `sheet.put` as an act | holds `view` | `grade` |
| `sheet.put` as a call | anyone | `act-required` (step 1, before any rank) |
| `sheet.put` on a machine whose policy is read-only | holds `converse` or more | `read-only` (a caller below the floor hears `grade` first) |
| any of the five, as the kind its row is | a `web-cards` device | `class` |
| `sheet.read`, `sheet.upload` | anyone | `not-offered` |
| `sheet.list` | any member | the summaries they view with something on them (N18), and the neutral door (N23) |

**`Calls.#sheet`** prepares the standing check, judges the call in the step it forwards it to the machine (`lost` at `view` is `grade`, and nothing is read: no body, and no view or lookup that would refresh a record or start the door's location), forwards it as `#forward` does (a read that rejects is made a result, `unavailable`), and answers through the function `execute` runs as it sends, the same preparation called again: `holds` at `view`, the result; `lost`, `grade`; the rest by rule 2 of §P4. For `sheet.body`, a result whose encoding passes the bound `execute` holds every result to is answered as `{ ok: true, output: { kind: 'too-large' } }`.

**`Calls.#sheetList`**: the input held to the schema; `sheet.list` asked of the machine; the summaries with something on them kept (N18); the standing check prepared, whatever was kept (N4); then, in the one step it sends, the bindings not ready is `unavailable` whatever was kept, each summary is kept only where the step answers `holds` at `view`, and `door` is always `{ known: false }`. `moved` by rule 2.

**The act.** In `Actions.#execute`'s `machine` branch, for a row whose target rule is `sheet`:

1. *Admission.* The standing check is prepared. In one step: the decision's `stands` false, or the step `moved`, decides the act again through the gate, once (`#again`); `lost` at `converse` refuses `grade`; else the act is accepted and sent as `machine.op` with `claim.sheet = decision.target.session` (no decided target is `malformed`). A refusal the gate reaches past the floor for a sheet row (`read-only`, or any other) carries the session and the rank it passed, and its `ack` goes only after a fresh standing check, so a caller whose binding moved hears `grade`. The check costs that `ack` one ranks read and one `sheet.session`, the cost an admission pays, so a stale binding and none still differ by that much: a caller with a stale binding held standing a moment before, and the difference needs an outage it does not control to begin at that one ask (the coordinator's ruling, 2026-11-29). An id placed nowhere waits on the machine's owners read as a placed one does, so the two refusals take the same path. A `machine.op` that rejects is an unknown outcome held to the completion's check like any other.
2. *Completion.* When `machine.op` answers, the standing check is prepared again, and in the step `done` is sent: `holds` at `view`, the outcome as today; `lost`, `{ state: 'unknown', reason: 'grade' }`; `unavailable`, or `moved` twice, `{ state: 'unknown', reason: 'unavailable' }`. Nothing is sent to the machine in either case: the door ran once.

Every `machine.op` sends `claim.clientClass = channel.clientClass` (N9), and no `pty.op` does: that branch builds one object for both, and `pty.op`'s claim is a closed shape without the field. `ActionsContext` gains `ranks`, `bindings` and `records` for the check.

**The query.** In `Queries.#ledger`: a stored target that starts with `sheet:` is placed through `askSheetSession` and `sheetPlacement`; `SheetUnavailable` is `unplaceable` (`unavailable`); a null placement is no binding (`refused`, `grade`); else the binding is `{ member, target, launchedBy, name }` and `Authorizer.#query` decides as for any session (the stored member; a `web-cards` asker is refused `class`, `sheet.put` not being among `QUERYABLE_BY_WEB_CARDS`). Then, for a sheet operation, the standing check is prepared (the second time this query asks `sheet.session`), and `route` sends what a function answers as it sends: `holds` at `view`, the state and outcome; `lost`, `refused` with `grade` and no outcome; the rest by rule 2. The ledger's answer is awaited before any of this, so nothing of the ledger is waited for after the binding was judged. `QueriesContext` gains `ranks`, `bindings` and `records`.

**The sources, once.** `endpoint.ts` hands the authorizer, `Calls`, `Actions`, `Queries` and `PlaneFeeds` the one record source (`authorization.records ?? this.rl10.members`) and the one `sheetBindings`, so a suite's fakes govern every path.

**The app sends none of them.** `test/lane-b/offer-coverage.test.ts` leaves the names of `SHEET_ENDPOINT_ONLY` out of its two cases on the device's half of an offer and holds them to a case of their own: every name of the list is offered; for each, the lane B adapter does not handle it and `dispatchOverLink` refuses it before the link, with a peer that listed `rl2.sheet` and with one that did not; and no other offered name is in the list.

### §P6 · The `sheet` feed, and how a feed hands a sheet over (M3)

`MachineFeed` and `MACHINE_FEEDS` (`apps/org-protocol/src/messages.ts`) gain `'sheet'`; `OFFERS.feeds` gains it; `PlaneFeeds` opens, closes, stops and tells it as it does the attention feed, its branch in `open` standing before the line that hands unnamed machine feeds to the attention feed. It names no session and no project. Admission is `Authorizer.#sub`'s, unchanged: any member, never a `web-cards` device. A `sub` of it on a channel where not both sides listed `rl2.sheet` is ended `not-offered` as it opens, with nothing read. The feed is `src/endpoint/sheet-feed.ts`.

    subbed { mode: 'snapshot', epoch: 'sheet:<this endpoint's boot>', seq: 0 }
    snap   body { sessions: SheetSummary[] }            // the sheets the member views that have something on them (N18)
    ev     body { session, summary: SheetSummary | null }   // `sheet.changed`'s payload; null: the record went, or the session left the member's view

**What the subscription gains** (`subscriptions.ts`): a last parameter on `snap`, `stands?: () => boolean`, set on each of its pages and read by `next` as `ev`'s is.

**How a feed hands a sheet over.** It is §P4's rule for a message that can wait, and it is one helper used by this feed and by the attention feed for every output that holds a sheet item (§P7). A feed holds one standing check for its member, prepared at its opening and again whenever its step answers `moved`.

| when | what happens |
|---|---|
| an output is worked out | the step is called for every session it names; only what `holds` at `view` is in it |
| it is queued | every message of it (an `ev`, each page of a snapshot) carries as its `stands` the step called again for every session it names: `holds` for each, or false. The stream window asks it in the step it takes the message, whenever that is: at once, when credit comes, or when the window has room again. So what is evaluated at the take is the binding, the kind and the rank as they are then, and nothing made before the wait |
| a predicate answers false at the take (a session `lost`; the ranks `moved`; the bindings not ready) | the stream ends `behind`, which `Subscription.next` does for any message that no longer stands; the device opens the feed again, the opening loads the spine and reads the ranks, and the new snapshot is cut afresh |
| `accessChanged`, or a hint (`session.changed`, `session.removed`), while something is queued | the step is called now for what is queued, so that the ordinary cases need no `behind`: an `ev`, or a snapshot none of whose pages left, that no longer holds is unqueued and worked out again; a snapshot part sent ends the feed `behind`; where the step answers `moved`, the subscription is held while the check is prepared again |

**What it hears.**

| it hears | it does |
|---|---|
| opened | prepares its standing check and reads `sheet.list`; changes heard meanwhile are laid over the answer; the snapshot is due |
| `sheet.changed { session, summary }` (the machine's event) | keeps the summary (drops it for null) and marks the session told |
| `session.changed`, `session.removed`, `accessChanged` | the table's last row; then what is due is worked out again |
| `onRoom` | the next output due |

**What is due.** One output is queued at a time, as in `AttentionFeeds`. The snapshot first: the summaries with something on them (N18) that the step answers `holds` for. Then, one session at a time: for a session told since it was last given and viewed, its latest summary, once, however many announcements came while one waited; but an announcement that leaves the summary as the device holds it is due only where the sheet has something answerable on it (an open, queued or hidden count above zero; N23). For a session the device holds a summary of and that is no longer viewed, or whose record went, `{ session, summary: null }`, which carries no predicate and is queued at once. A session the device holds nothing of and does not view is never named.

**When the bindings cannot be read** as an output is worked out (the step answers `unavailable`, or the preparation throws): for the snapshot, and for a session the device holds a summary of, the feed ends `unavailable`, as when `sheet.list` fails. For a session the device was given nothing of, nothing ends and nothing is sent: it stays told, and is worked out again with the next output, at the next `accessChanged`, and on the subscriptions' re-check backoff (`EndpointOptions.subscriptions.recheckRetryMs`). The snapshot is worked out only after the check was prepared, whatever the machine lists (N4).

It also ends `behind` past the backlog bound, as the attention feed does.

### §P7 · The attention feed and the attention list (M3)

**Every sheet item is admitted by the resolver, for every device.** A sheet item (`questionOfItem(item.id)`, `src/shared/attention/sheet-item.ts`) is ranked on its own engine session, at `view`, by the standing check; any other item on its app session's placements, as today. So an app session's list is cut item by item, and what a device was given is compared item by item, so a list the cut leaves the same is not sent again. An output that holds a sheet item is handed over as §P6 says, its messages carrying the predicate; one that holds none goes as it goes today. The feed's check is prepared at its opening whatever the machine lists (N4). Bindings that cannot be read touch sheet items alone (the coordinator's ruling, 2026-11-29; an index outage is no reason to fail what holds no sheet, and existing feeds run where the bindings are never ready): every other item goes as today; a sheet item the device was given nothing of is deferred and worked out again on the re-check backoff (§P6), each retry asking `sheet.session` with no session so that it is also a load trigger for a spine that was refused or yielded; and only a sheet item the device holds ends the feed `unavailable`. An app session's placements are read only for its items that are not sheet items, so a group of sheet items alone waits on no placement.

The `attention.list` call does the same in `Calls`: the machine's answer, then the standing check prepared, whatever the answer holds, then, in the one step it sends, each sheet item is kept where the step answers `holds` and withheld otherwise (the bindings not ready included: the answer is not `unavailable` for it), and every other item by today's cut, its placements read only for those items.

**What depends on the capability** (`sheetListed`, §P8):

| | not both sides listed `rl2.sheet` | both listed |
|---|---|---|
| a sheet item the step admits as a terminal session's (`holds`, lane A) | withheld | sent to a viewer |
| the feed's read of the machine | `attention.list` | `attention.snapshot` |
| snapshot body | the array of items, as today | `{ items: AttentionItem[], silent: AttentionId[] }` |
| change body | `{ appSessionId, items }`, as today | `{ appSessionId, items, silent: AttentionId[] }` |

The first row is read from the step's own verdict, in the step the item is cut and again in the queued message's predicate: on a channel of the first column a sheet item stands only while the step answers `holds` with lane B, so an item that turns out to be a terminal session's while it waits is not sent there, though its member views the session.

`silent` is, of the items given, those the machine holds silent: from `attention.snapshot` at the opening, replaced per app session at each `attention.changed` from that event's `silent`. The `attention.list` call withholds and sends a terminal session's sheet items by the same column.

In a scene where no binding moves, a channel of the first column receives the same messages as master: a MAWS-run session's sheet item is placed by the resolver on the target master's cut gave it, and nothing else of the feed changed for that channel, but for the order of sessions. The sessions of an attention snapshot, of `attention.list` and of competing due changes go in the order of the earliest `createdAt` among the items of that session sent to that caller, ties by app session id (an emptied session keys on the items last delivered to it, or first where none were); that is master's order except where an earlier item settled, a restored item arrived late or times tie. Master's order is the uncut map's insertion order, which an item the caller cannot view moves, and main's notifier posts a snapshot's unseen items in the wire's order of sessions (`onRemote`, `src/main/attention/notifier.ts`), so the order is a caller's own view (the coordinator's ruling, 2026-11-29). The `sheet` feed, which has no consumer yet, orders by engine session id.

### §P8 · The capability, and what each peer sees (M3)

`src/endpoint/capabilities.ts`: `ENDPOINT_CAPABILITIES` gains `'rl2.sheet'`: the endpoint offers `sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.put` and `sheet.list`, serves the `sheet` feed, and words the attention feed as §P7's second column, the last two only where both sides listed the name. `RL2_PROTOCOL.minor` rises by one over whatever master holds. `endpoint.ts` gives `Calls` and `PlaneFeeds` one predicate:

    /** Both sides listed `rl2.sheet` on this channel: the device in its `h1`, this endpoint in the `h2` it sent (so not while the name is withheld). */
    sheetListed(channel: RemoteChannel): boolean

`src/main/machines/remote/capabilities.ts`: `DEVICE_CAPABILITIES` is not changed (N19). `EndpointCapability` gains `'rl2.sheet'`, and the file gains the one predicate a device asks before it sends anything of the sheet:

    export const sheetOffered = (peerCapabilities: readonly string[] | null): boolean => peerCapabilities?.includes('rl2.sheet') === true;

`test/support/sheet-device.ts` is the suites' and the live rig's client of the sheet over a test device's channel. It sends a sheet call, a sheet act and the `sheet` `sub` only where `sheetOffered` holds for the endpoint's `h2`, answers `not-offered` itself otherwise, counts what it sent, reads pages through `takePage`, and can be told to send regardless (for the cases that show what the endpoint answers).

| peer | what it sees |
|---|---|
| the MAWS app of any build, against this endpoint | one more name in `h2`, which it does not read. It asks nothing of the sheet (N21) and lists no `rl2.sheet`, so its attention feed keeps today's shapes and carries no terminal session's sheet item. A MAWS-run session's sheet item reaches it as today, but for one whose app session has moved to another engine session, which is no longer sent on that session's standing |
| a phone page of any build | every sheet name and the `sheet` feed are `class`; its cards, answers and notifications are untouched |
| a device that lists `rl2.sheet`, against an endpoint that does not (an older build, or this one with the name withheld) | `sheetOffered` is false: it sends no sheet request and no `sub` of a feed the endpoint may not know. Its attention feed arrives in today's shapes, which is why the new shapes hang on the endpoint's listing too. Were it to ask all the same: this build with the name withheld answers a call, an act and the `sub` `not-offered`; a build older than the name reads the `sub` as malformed and closes the channel |
| an app older than this `mawsd` on one Mac (the wire) | calls none of the new commands; no schema it reads changed; its puts are stamped `maws` as before |
| the hub | nothing: no listing field, no count, no frame |

### §P9 · What the components draw: Y2 (M1)

- `SheetHost.body` (`src/renderer/src/sheet/host.ts`) returns `Promise<RemoteSheetBody>`; a local host's return type still satisfies it. `ReferenceView` (`ReferenceView.tsx`) draws `too-large` where it draws `gone`, with `SHEET_WORDS.tooLarge`, **"Too large to show on this device."**; the reference's path and line range, which its head draws, stay.
- `SessionSheet` takes `tooLarge?: SheetTooLarge` and passes each card whether it is one. `QuestionCard` draws such a question as its header and the same sentence, with no option, text field, attachment, Dismiss or queued state; `OutcomeCard` draws such an outcome as its header and the sentence, with no answer text and no control. The sheet's Send, its count and its lines are built with `sendOf(…, tooLarge.questions)`; the memory is not told, so a draft on such a question stays where `reconcile` keeps it and is offered again when the question is drawable again.

Both are states no local surface can reach: the local windows and the local page read the model and whole bodies, and pass no `tooLarge`.

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves. "Both kinds" means the clause's tests run for a terminal session and for a MAWS-run session.

| clause | what it says | proven in |
|---|---|---|
| A1 | a caller holding `view` reads the view, its lookups and a body and is refused a put; one holding `converse` puts lines; one holding `list` or nothing is refused each (both kinds) | M2 |
| A2 | `sheet.list` shows a caller no session it does not view | M2 |
| A3 | the `sheet` feed shows a caller no session it does not view, and tells a change to a subscriber that views the session and to no other (both kinds, over a sealed channel) | M3 |
| A4 | the resolver: an id an app session named before a `/clear` is never ranked through that app session (refused while no record names it; ranked on its own record once the index holds its transcript as one); the spawner is admitted before hand-off and not after | M2 |
| A5 | a caller that loses its standing while a body is on its way is not sent it: by a share removed, and, its shares unchanged, by the binding moving | M2 |
| A6 | the same for a feed message, waiting for the device's credit | M3 |
| A7 | an act replayed under its operation id is answered from the ledger and does not reach the door; the same lines under a new operation id reach it with the same keys | M2 |
| A8 | a query of a sheet act after the caller lost the session is refused, and the completion of a put whose caller lost the session while the door ran says nothing of the sheet | M2 |
| A9 | a line arrives stamped by the requester's class whatever it claimed | M1 (the handler and `byOf`), M2 (over the channel) |
| A10 | a view of a record whose closed history alone exceeds the bound still lists a small open question, which is then answered; so does one whose pending outcomes alone exceed a page, and one with an oversized item ahead of the small question, which arrives as a stub | M1 (the cut, on built records), M2 (read and answered over the channel) |
| A11 | a surface handed one page of two keeps its drafts | M1 |
| A12 | a body over the bound answers as too large, and the reference viewer draws it | M2 (the answer), M1 (the drawing) |
| A13 | a terminal session's sheet attention item reaches a remote subscriber (where both sides listed `rl2.sheet`) | M3 (its first test fails on master) |
| A14 | a device that subscribes after the first scan learns which items are silent | M3 |
| A15 | the phone's class is offered none of it | M2 (the names), M3 (the feed) |
| A16 | a device or an endpoint that did not list `rl2.sheet` is sent nothing new, with today's question and permission paths unchanged for it | M2 (the app sends none), M3 (an older device; a newer device against an older endpoint) |
| A17 | live, on one Mac: a scratch native device against a real record and the real door, a view read, a body fetched, a Send applied, the same Send under a new operation id applied once, their sizes and times recorded | M4 |

## Plan of Work

Four milestones. M1 changes nothing a remote caller can reach. M2 opens the rows. M3 opens the feeds and lists the capability. M4 is the live run and the acceptance.

### M1 — The shapes, the wire and the service's remote side

**At its end.** The spine answers a page of a session's view and a lookup; a put that arrives under a claim is stamped from the claim's class and refused for any class but a native device's; the ledger stores a sheet act under its session; the spine says which app session names an engine session, and what of its attention list is silent. The components draw a body too large to send, and a question and an outcome too large to send, and a Send leaves such a question out. No offer row exists for any of it, so no remote caller reaches it.

**Touches.** New: `src/shared/sheet/view.ts`, `src/services/sheet/remote.ts`, and their tests. Changed: `src/shared/sheet/words.ts` (`sendOf`'s parameter); `src/shared/ipc/schema/sheet.ts`, `names/sheet.ts`, `grades/sheet.ts`; `src/shared/ipc/schema/attention.ts` with its names and grades; `src/shared/ipc/schema/machine.ts`; `src/shared/ipc/client.ts`; `src/shared/ipc/names.ts` (the main-only set); `src/shared/ipc/wire.ts` and the three pinned files; `src/services/machine-ops.ts`; `src/services/sheet/service.ts` (`registerSheet`); `src/services/attention/service.ts`; `src/services/spine-root.ts`; `src/endpoint/by-effect.ts` (a `NO_RULE` row for each of `sheet.view` and `sheet.lookup`, which `test/endpoint/by-effect.test.ts` requires of a by-effect name); `src/renderer/src/sheet/host.ts`, `ReferenceView.tsx`, `SessionSheet.tsx`, `QuestionCard.tsx`, `OutcomeCard.tsx`, `copy.ts`.

**Interfaces.** Exposes §P1, §P2, §P3 and §P9. Consumes C3's service, reader and components.

**Decisions.**

- Records for the size cases are built in a temporary directory with `test/support/sheet-records.ts`, never added to the pin: a `state.json` whose `closed` map encodes past 4 MiB beside one open question; one whose `pending` holds forty outcomes of 20,000 characters each beside one open question; one whose first open question holds 600 KiB of text (an imported question, which has no bound) ahead of a small second one; one with a pending outcome whose question has 4,000 options (each label is cut, their number is not); one whose `closed` holds an entry with a 20 KiB receipt.
- The digest is over the items of every page in order, so two cuts of one model are one cut whatever the page a caller asked for.
- `registerSheet`'s handlers take the context as their second argument (`ServiceHandler`, `src/shared/spine/bus.ts`); the page server's calls reach the service in process and never these handlers, so the page's own `by: 'page'` is untouched.
- The copy is one sentence used three times. It is the composite's; no other string is added.

**Does not touch.** `src/endpoint/` beyond the two `NO_RULE` rows; `apps/`; `src/main/`; the renderer's stores and tools; `src/shared/sheet/model.ts` and `read.ts`; `src/shared/ipc/schema/host.ts`; `src/services/sheet/owed.ts` and anything of C5's.

**Proves.** A9 at the handler, A10 at the cut, A11, A12's drawing. Its tests also pin:

- The wire: `classifyWireChange` between the manifest as master has it and the regenerated one reports additions only.
- `viewItems`: the order of the four collections; nothing of `closed`; no `sent` entry with a verdict; a queued retraction present.
- `cutPages`: no item split; every page's encoding at most `SHEET_VIEW_PAGE_BYTES`; the built records (the closed history: one page holding the open question; the pending outcomes: more than one page, the open question in the last; the oversized question: a stub in its place and the small question after it; the outcome with 4,000 options: a `pending` stub in its place and the items after it); every stub under 4 KiB.
- `takePage`: page 0 of two answers `whole: null`; both answer the whole; a page of another cut arriving between them answers null and starts again only at a page 0; and, with `reconcile`, a memory holding a draft on a question of page 1 keeps it when only page 0 was taken, because no model was made.
- `modelOfView`: equal to the model less `closed` and the verdicts for a view with no lookup; with a lookup's `sent` and `closed`, `reconcile` retires an act the lookup says was accepted; a stub is in `open` or `pending` at its place and in `tooLarge`, and no question or outcome of the model carries a field that says so.
- A drawable question turning into a stub while it holds a draft: a view whose question holds a confirmed draft, then a view in which the same question, at the same revision, is a stub (a queued answer of 20,000 characters on a question just under the bound). The draft is still in the memory after `reconcile`; with another card answered, `sendOf(…, tooLarge.questions)` builds exactly that other card's line, `ids` holds that question alone and `left` is 0; when a later view shows the first question drawable again, its draft is drawn and counted.
- `viewPage`: two calls with no change between them answer one `cut`; a queued line appended between them answers another `cut` with the same `seq`; a page past the end answers no items; a session with no record answers `exists: false`.
- `lookup`: named keys and ids only; more than 200 of either is the schema's refusal; the 20 KiB entry's id is in `tooLarge.ids` and nowhere else, and the same lookup asked again answers the same.
- The put's handler: a local context stamps `maws`; a remote context with a native claim stamps `maws` over a line that said `desk` or `page`; `byOf('web-cards')` is `desk`; a remote context with a `web-cards` claim, and one with no claim, are refused and the stand-in door is not run (its inbox is unchanged).
- `sheet.read` and `sheet.upload` under a remote context answer nothing of the record.
- `machine.op`: a claim with `clientClass` reaches the handler's `op`; the ledger's entry holds no `clientClass`; a claim's `sheet` is stored as the target `sheet:<id>`, which `machine.opQuery` answers; a `sheet` that is not a session id is the schema's refusal; an artifact act's target is stored as before.
- `sheet.session`, registered by the real `registerSheetRemote` and asked through the bus: no session answers null; a named session the index holds answers its app session and spawner; with the bindings not ready the command fails with a session and with none (the readiness is asked before the input is looked at).
- `viewPage`'s door (N23): a sheet with an open question answers the service's door; a sheet with a pending outcome alone, and no sheet, answer `{ known: false }` whatever the service's door is, and the whole page for each is the same before and after the door moved.
- A stub rebuilt into the model validates: `modelOfView` over a view with an `open` stub, a `pending` stub of an answer and a `pending` stub of a dismissal answers a model that `SheetModelSchema` takes, each stub's outcome held to `SheetOutcomeSchema` and its question to `SheetQuestionSchema`.
- `attention.snapshot`: the list's items, and as silent the ones `setSheetItems` was told were.
- `ReferenceView` with a `too-large` body, and `QuestionCard` and `OutcomeCard` with `tooLarge`, each drawn with the sentence and, for the cards, with no control (`fixtures.test.tsx`'s way).

**Nothing in use changes, shown by:** every existing suite of `src/services/sheet/`, `src/shared/sheet/` and `src/renderer/src/sheet/` passing unedited (`sendOf`'s new parameter has a default, and `SheetHost.body`'s wider type takes every existing host); `test/endpoint/grades.test.ts`'s section "the sheet, refused to every remote caller until C6" passing unedited and extended by the two new names (`not-offered` under the real table, `no-rule` under its fixture table); `e2e:sheet-page` and `e2e:transcript` green (the local page and the app's side sheet over the changed components).

**Gate.** Class 1a, `e2e:sheet-page`, `e2e:transcript`.

**As built** (what a later milestone consumes, where it differs in a detail from §P1 to §P3):

- `DoorStateSchema` and `DoorState` live in `view.ts` (the page schema needs them, and `schema/sheet.ts` imports the page's), re-exported from `@shared/ipc/schema/sheet`; `NEUTRAL_DOOR` is exported beside them. `SheetLookupKeysSchema` and `SheetLookupIdsSchema` are the wire's bounded name arrays; `ClaimClientClassSchema` is the claim's class.
- `sheet.session` fails as a plain error (`internal`) while the bindings are not ready, before its input is read; so `askSheetSession` reads any failed answer as `SheetUnavailable`. Its placement omits `launchedBy` where the record names no spawner. Both main-only names are asked through the bus's main path (`bus.main`): its client path refuses them (`forbidden_sender`). That `mawsd`'s services front serves them to the endpoint's dispatch, as it serves `machine.op`, is M2's first channel test to show.
- `sheet.view`'s `page` defaults to 0; a page of no readable sheet (no record, or one `service.read` answers null for) is `exists: false`, `cut` the digest of `[[]]`, `pages: 1`. `attention.snapshot`'s input is `{}` (strict), registered in `src/services/attention/service.ts` beside `attention.list`; `spine-root.ts` makes the bindings inside the sheet service's block, so `SpineRoot.sheetBindings` is absent exactly where the sheet service is.
- `takePage` ignores a page of the held cut at or past its `pages`, and a page of another cut that is not page 0 leaves the holding as it was. A stub copies `{ agentId, name }` of an agent asker and `{ agentId }` of a recipient, nothing more; worst case it encodes to about 4,080 bytes. The stub schemas hold the bounds the model holds (header 60 code points, an agent's name 200, an agent id 1 to 128, `callId` 1 to 256), as refinements, so the wire's JSON Schemas did not move: a stub that parses rebuilds into a model `SheetModelSchema` takes.
- Pins a registry change meets that the Touches list did not name: `src/shared/machine/coverage.test.ts` with `address-paths.json` (every addressed path, and `REVIEWED_STRING_RECORDS` for a string-keyed record), `test/support/spine-lists.ts` (held by `spine-root.test.ts` and `daemon-spine.test.ts`), `src/shared/ipc/schema/sheet.test.ts`'s command count, and `e2e/support/cross-build-samples.ts`; the gate adds `e2e:cross-build` to a run whose wire moved. `wire-manifest.json` was spliced from the generator's own output printed on Actions (nothing runs on the authoring machine); `wire-fingerprint.json` did not move; `routes.json` was written by hand to the classifier's answer.

### M2 — The resolver, the standing check, the rows, the act and its query

**At its end.** A test device on a sealed channel reads a session's view, its lookups and a body, lists the sheets it views, and appends lines under an act, for a terminal session and for a MAWS-run session, each held to its rank through the resolver at the decision and again at every hand-over. A put is in the machine's ledger under its session, its completion and its query are checked as they are sent, and the app sends none of the five names.

**Touches.** `src/endpoint/targets.ts`, `offers.ts`, `by-effect.ts`, `authorize.ts` (`Reads.placing`, `SessionRanks.holds`'s type; no step is edited), `calls.ts`, `actions.ts`, `queries.ts`, `endpoint.ts` (the record source, the bindings and the ranks handed on; `EndpointOptions.sheetBindings`); `src/mawsd/daemon.ts` (the one line that hands the seam in). New: `src/endpoint/sheet-standing.ts`, `src/mawsd/sheet-seam.ts` with its test; `test/endpoint/sheet-target.test.ts` (the rule and the check, on fakes), `test/endpoint/sheet-rows.test.ts` (over the channel), `test/support/sheet-device.ts` (§P8's client, its capability gate added in M3). Edited: `test/endpoint/grades.test.ts` (C3's section is replaced by a line pointing at the new suite, with its two still-true cases kept: `sheet.read` and `sheet.upload` are `not-offered`), `test/endpoint/by-effect.test.ts` (three rows are rules now), `test/lane-b/offer-coverage.test.ts` (N21's exemption and its own case), `test/endpoint/fake-services.ts` (its machine answers `sheet.session` with no placements unless a test gives it an index, as an index that holds none of the named sessions).

**Interfaces.** Exposes §P4 and §P5. Consumes M1's `sheet.session`, `SpineRoot.sheetBindings`, the handlers of §P3, the claim's `clientClass` and `sheet`, and `RemoteSheetBody`.

**Decisions.**

- `sheet-rows.test.ts` runs the real sheet service over a temporary sminos home and the stand-in door behind the fake services' `machine` dispatch, with `machineOps` over a real ledger, so a put crosses every layer this child writes. Its record source is a fake, as in `grades.test.ts`; its index is one table the test owns (engine id to app session and spawner), which answers `sheet.session` and is the `sheetBindings` the endpoint is made with, so the two never differ; a test can change it, make it not ready, and hold `sheet.session`'s answer behind a gate.
- The two kinds are one parameterised block: the same assertions over a lane A record and over a lane B record with a binding.
- A hand-over is shown by holding the last thing it waits on and moving the world before letting go: for a call, the machine's answer or the standing check's own `sheet.session`; for a put's completion, the stand-in door's barrier; for an act's admission and for a query, the standing check's `sheet.session` (a query's ledger answer comes before its binding is judged, so holding that proves nothing).
- What the suites show of a resend is what the stand-in door can show: which lines reached it and under which keys. That the session's step applies a line once is the real step's to show, in M4.
- The door's budget is a fact to pin, not to assume: a put the stand-in door's barrier holds for 12 seconds still answers `done`. Should the endpoint's dispatch prove bounded at the default 10 seconds, the bound is lifted for `machine.op` carrying `sheet.put` to `SHEET_PUT_BUDGET_MS`, in `src/mawsd/front.ts`, and that is written here.

**Does not touch.** `WEB_CARDS`, `QUERYABLE_BY_WEB_CARDS`, `#asPending`, `stepUpRequired`; `attention-feed.ts`, `plane-feeds.ts`, `subscriptions.ts`; `apps/org-protocol`; the capability lists; `src/main/`.

**Proves.** A1, A2, A4, A5, A7, A8, A9 over the channel, A10 over the channel, A12's answer, A15 for the names, A16 for the app. Its tests also pin:

- §P4's table, row by row, at `sheetPlacement` and again over the channel for the rows a device can tell apart; the last row as `unavailable` for a caller who owns the session and for one who holds nothing.
- The spawner: admitted to the view and to a put while the app session is not handed off; `grade` once it is and no record is held; by the record once one is.
- The binding moving during a read, the caller's shares unchanged (A5): the spawner, before hand-off, asks a body; while the machine's answer is held the table's binding for the id changes to none (the app session rebound), with no `session.changed` said; the device receives `grade` and no body. The same with the binding changed while the check's own `sheet.session` is held, which answered the old binding. And a MAWS-run placement for which a terminal session's record of another member arrives while the answer is held: `grade`.
- The binding moving during admission: the table answers the decision with the app session; while the admission's `sheet.session` is held the binding changes to none; and, for the kind, a terminal session's record of another member is put in the record source then. Each: `ack refused`, `grade`, the door not run.
- A share removed during a read: `grade`, no body (the first form of A5).
- A `sheet.put` sealed with a `context`, or with an `action.session` that is not its args' `session`, is `malformed`.
- A caller holding nothing is answered `grade` for an id that exists and for one that does not, and the machine is asked `sheet.session` once in each case and nothing else, and the bindings are not read (the fake services' record of requests, and the table's of reads). No sheet request reads the engine host (`session.status` is never asked).
- The act: `ack accepted`, `done` with `{ ok: true, results }`; the inbox's line says `by: 'maws'` where the device's said `desk`; `machine.opQuery` answers the target `sheet:<id>`.
- The completion (A8): with the door held, the caller is moved from `converse` to `view`, and `done` carries the door's results; moved below `view`, `done` carries `{ state: 'unknown', reason: 'grade' }`, the inbox holds the lines once, and the door is not run a second time; with the bindings not ready as the door answers, `{ state: 'unknown', reason: 'unavailable' }`.
- The replay (A7): the operation sealed again under its operation id (a new nonce, the same args: what a device sends after a lost acknowledgement) answers `done` with the first result and the stand-in door's log shows one run; the same sealed bytes sent twice are refused `replayed` by freshness before anything is read; the same operation id with other lines is the ledger's `op-conflict`. The same lines under a new operation id: the door's log shows a second run with the same keys and the same lines.
- The query (A8): answered to the sender while they view the session; `grade` after their share is removed; `grade` for another member; `unavailable` while the bindings are not ready; and, with the second `sheet.session` of the query held (the one the standing check's preparation asks, after the decision), the share removed and the read released: `refused`, `grade`, no outcome.
- The phone's device: `class` for each of the five names sent as the kind its row is, and for a query of a sheet act; `not-offered` for `sheet.read` and `sheet.upload`, as for anyone.
- `sheet.list`: a member who views two of four sheets gets those two; a drained sheet is left out; `door` is `{ known: false }` for a caller who views none and for one who views all, whatever the machine's door is. A binding that moves between the machine's list and the hand-over (the check's `sheet.session` held meanwhile) takes its sheet out of the answer, the others judged in the same step. Below the floor (N23): with the bindings not ready, a machine with no sheet and a machine with one sheet the caller cannot view both answer `unavailable`; ready, both answer the same empty list, and the machine was asked the same requests in both.
- The view below the floor (N23): a member who views a sheet with a pending outcome alone reads its view; another member's private sheet is then read on the machine, which moves the door; the first member's view, read again, is the same reply, whole.
- The seam (`sheet-seam.ts`): not ready while the spine's root is null and while its index is unavailable; ready, and answering a binding, once it is loaded; one object with what `sheet.session` answers.
- The body: a reference of 3.5 MiB of image bytes answers `{ kind: 'too-large' }`; one of 100 KiB answers its bytes.
- A view of each of M1's built records is read whole through `takePage`, and its small question answered by an act.
- The offer-coverage suite's new case (§P5), and its two older cases unedited for every other name.

**Nothing in use changes, shown by:** every other suite of `test/endpoint/` and `test/lane-b/` passing with no case edited (the files edited are named above: two lose a refusal this milestone ends, one gains a named exemption, one double answers a read it was never asked before); `e2e:remote`, `e2e:lane-a` and `e2e:desk-web` green.

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`.

**As built** (what M3 consumes):

- `src/endpoint/sheet-standing.ts` holds `prepareSheetStanding` as §P4 writes it, `NO_SESSION` (`''`: a step called with it reads the bindings' readiness alone, which is how a list or a snapshot with nothing kept still answers `unavailable` alike), and `judgedOnce(standing, prepare, judge, unavailable)`, rule 2 written once: a reply that may return a promise of itself when it must prepare again, settled in a loop so the send stays in the step that judged. A feed's predicate calls the step directly per message; the prepare-again on `moved` for a feed (hold the subscription, §P6) is M3's to build.
- `endpoint.ts` holds the one `recordSource`, `sheetBindings` (default `NO_SHEET_BINDINGS`, never ready, where `EndpointOptions` gives none) and `ranks` (`member => this.authorizer.ranks(member, now)`), handed to the authorizer, `Calls`, `Actions` and `Queries`. `PlaneFeeds` is not given them yet; M3 does, with the table without the five rows while `rl2.sheet` is withheld. `mawsd` reaches the bindings through `EndpointExtras.sheetBindings` (`src/mawsd/endpoint-seam.ts`), and `src/endpoint/index.ts` exports `SheetBindingSource` (the lint rule lets `mawsd` import the endpoint only through it).
- The standing step turns a binding read that throws after `ready()` answered true (the index's read is a synchronous SQLite read, which can fail on its own) into `unavailable`, and `NO_SESSION` never calls `of`. A machine read that rejects, as one that answers a failure, is made a result (`unavailable`) and then held to the same publication check, so a caller below `view` hears `grade` whatever became of the read (N23). `Calls.#sheet` judges a failed machine answer too, so a caller who holds nothing hears `grade` and nothing of the machine's error.
- In a list (and so in any output that names several sessions, §P4 rule 3), only the readiness step, read before any summary, answers the whole `unavailable`; a candidate whose own binding read fails is withheld as one not viewed, so the reply of a caller who views nothing does not depend on it. A viewer can then get a list short by that row on a transient read error: it fails closed. A path that names one session answers `unavailable` for a failing read, existing or not. `QueriesContext`'s `ranks`, `bindings` and `records` are optional (a sheet target with them absent is `unplaceable`), so `queries-machine.test.ts` builds `Queries` unedited.
- No `SHEET_PUT_BUDGET_MS`: neither `front.ts` nor the daemon's services dispatch bounds a `machine` command by time, and the 12-second held-door case answers `done`; the service's own `putMs` (25 s) is the only bound.
- `isAction` (`apps/org-protocol/src/action.ts`) drops an `action.session` that comes without a `context`, so the rule's "an `action.session` that differs" reaches the endpoint only with a context, which is `malformed` on its own; the rule checks it as written, and the suite sends what the wire carries.
- `test/endpoint/sheet-world.ts` is the suites' world (an org with a machine owner, a native and a `web-cards` device of a second member, a third member; the index table with `ready`, holds on named dispatches, the door's barrier, the inbox, the ledger, the records), which M3's suites can reuse. `test/support/sheet-device.ts` has no capability gate yet: M3 adds it. The production route of `sheet.session` and `attention.snapshot` (the services front to the endpoint's dispatch) is shown by a `MawsdScene` case in `src/mawsd/sheet-seam.test.ts`; end to end it is M4's.
- `by-effect.test.ts` turned four rows into rules (view, lookup, body, put), not the three Touches counted.

### M3 — The `sheet` feed, the attention feed's cut and silence, the capability

**At its end.** A device that subscribes to the machine's `sheet` feed is told the sheets it views and each change of them, and nothing of any other, each message checked as it leaves. Every sheet item on the attention feed and in the attention list is admitted by the resolver; where both sides listed `rl2.sheet`, a terminal session's "Question waiting" item reaches the subscriber and the feed says which waiting items are silent. The endpoint lists `rl2.sheet`, and a device has the predicate it asks before it sends anything of the sheet.

**Touches.** New: `src/endpoint/sheet-feed.ts`, the hand-over's helper beside it (§P6), `test/endpoint/sheet-feed.test.ts`, `test/endpoint/sheet-old-endpoint.test.ts`. Changed: `apps/org-protocol/src/messages.ts` and `channel.ts` (the feed's name, the minor) with their tests; `src/endpoint/subscriptions.ts` (`snap`'s `stands`), `offers.ts` (`feeds`), `plane-feeds.ts`, `attention-feed.ts`, `calls.ts` (the `attention.list` cut), `capabilities.ts`, `endpoint.ts` (`sheetListed`; the table without the sheet while the name is withheld); `src/main/machines/remote/capabilities.ts` (`sheetOffered`, the type); `test/support/sheet-device.ts`; `test/endpoint/attention-feed.test.ts`, `feeds.test.ts` and `each-session.test.ts` (added cases; no existing case edited: the first file's channel stand-in gains the `capabilities` field a real channel has, an empty list, and its machine answers `sheet.session` with no placements); the pins that hold the capability list or the minor (`apps/org-protocol/test/messages.test.ts`, and what `test/cross-build/` compares), each moved by the name alone.

**Interfaces.** Exposes §P6, §P7, §P8. Consumes §P4's `prepareSheetStanding`, M1's `attention.snapshot`, and the record source and ranks `endpoint.ts` hands on.

**Decisions.**

- The first test written is A13's, against master's behaviour: a lane A record, a binding and one sheet item under the terminal session's app session; a subscriber on a channel where both sides listed `rl2.sheet`, who views the session, receives the item. It fails before the change (master cuts the item whatever was listed) and passes after.
- The transitions of both feeds are tested on a channel stand-in with the machine, the bindings, the ranks, the device's credit and the channel's stream window in the test's hands, as `attention-feed.test.ts` is. The proofs a reviewer must not have to take from a stand-in are run over a real sealed channel in `feeds.test.ts`, for both kinds of session: a subscriber and a non-subscriber of each sheet, and a revocation while a message waits.
- Whether the sheet feed and the attention feed share more than the hand-over's helper is the executor's call on the diff. A shared base that edits an existing case of `attention-feed.test.ts` is the wrong side of that call.
- The older-endpoint scene uses the switch the endpoint has (`MAWS_E2E=1` with `MAWS_E2E_ENDPOINT_WITHOUT=rl2.sheet` in the environment the endpoint is made with, `endpoint.ts`), which this milestone makes true to its purpose for the sheet: with `rl2.sheet` withheld the endpoint behaves, to a device, as one that has none of it, but for the one thing a build cannot unknow, the feed's name, which it refuses where an older build would close the channel.

**Does not touch.** `DEVICE_CAPABILITIES`, `remote-attention.ts`, `dispatch.ts` and every adapter of `src/main/`; `apps/desk-web`, `apps/desk-hub`; `notify.ts`; the `cards` view; the rows of M2.

**Proves.** A3, A6, A13, A14, A15 for the feed, A16. Its tests also pin:

- The snapshot holds only viewed sheets with something on them; a session shared a moment later arrives as a change; one unshared goes as `{ session, summary: null }`; a member who views nothing holds an open, empty feed.
- A6, by a share: a change queued while the device has no credit, the member's share then removed (which the endpoint hears as a change of access), credit then given: the device receives `summary: null` for a session it held and nothing for one it did not.
- A6, by the binding, the shares unchanged and no event said: a change queued with no credit; the table's binding for the session changes to none; credit is given: the message is not transmitted and the stream ends `behind`; the feed opened again gives a snapshot without the session. The same with a terminal session's record of another member arriving for an id placed as MAWS-run.
- The full window (the predicate is asked at the take, not kept from before the wait): credit in hand and the channel's stream window full, a change queued; the binding moves, no share changes and no `session.changed` is said; the window is released: the message is not transmitted and the stream ends `behind`. The same scene with nothing moved transmits it.
- The bindings not ready at the take (the spine released while a message waited) end the stream `behind`, and the feed opened again is served.
- A page of a snapshot carries the predicate as an `ev` does: a second page waiting for credit, its session's binding moved, is not transmitted and the stream ends `behind`.
- A snapshot of which a page left when the rights moved ends the feed `behind`; a machine that cannot answer `sheet.list` ends it `unavailable`.
- Below the floor (N23): with the bindings not ready, a subscriber who views nothing receives the same messages whether the machine holds no sheet, or one it cannot view that changes; with it answering again, a sheet newly shared to them is told. An announcement that leaves a summary unchanged is told for a sheet with an open question and not for one with a pending outcome alone.
- Two announcements with one summary are two changes heard and one told.
- The attention feed, on a channel where both listed: a terminal session's sheet item reaches a viewer and its other items do not; a MAWS-run session's sheet item is sent on its own engine session's standing; an item of a session unshared, or whose binding moved, while it waits for credit is not sent.
- A kind that changes where the member views both placements: on a channel where the device did not list the name, a MAWS-run session's sheet item waits for credit; a terminal session's record arrives for its engine session, owned by the same member; credit is given: the item is not transmitted there (the step answers `holds` with lane A). On a channel where both listed, the same scene transmits it.
- The attention feed, on a channel where the device did not list the name: no terminal session's sheet item; a MAWS-run session's sheet item whose app session has since been bound to an engine session of another member is not sent to that member, who is sent it on master; the machine is asked `attention.list` and never `attention.snapshot`; and in a scene where nothing rebinds, the device's messages equal, whole, what master sends for it.
- Silence (A14): on a channel where both listed, a device that subscribes after the items were first told gets `{ items, silent }` with the silent ids, and a later change carries its own.
- The `attention.list` call: a sheet item whose app session rebinds between the machine's answer and the placements is not kept on the new session's standing; on a channel where both listed it keeps a terminal session's sheet item for a viewer and drops it for anyone else.
- A `web-cards` device's `sub` of the `sheet` feed is `class`; a native device's that did not list `rl2.sheet` is `not-offered`, and the machine is asked nothing for it.
- The older endpoint and the newer device (`sheet-old-endpoint.test.ts`, over a sealed channel): the endpoint's `h2` lacks the name; the device, which lists it, asks through `sheetOffered` and its client's count of sheet requests and of `sheet` subs sent is zero; its attention feed's snapshot is an array and each change reads through `attention.changed`'s schema, with a sheet item in the list; a question and a permission pending on a MAWS-run session and a question on a terminal session are answered by `session.answer` and `sminos.answer` as `grades.test.ts` answers them; and, told to send regardless, each of the five names and the `sub` are `not-offered`.
- `dispatchOverLink` sends none of the eight `sheet.*` names over a link, whatever the peer listed; `DEVICE_CAPABILITIES` does not hold `rl2.sheet`.

**Nothing in use changes, shown by:** every existing case of `attention-feed.test.ts`, `feeds.test.ts` and `each-session.test.ts` passing unedited, on doubles that gained only the two things named under Touches; `e2e:remote` green (the app against this endpoint: its Needs you, its notifications and its answers over a machine link); `e2e:desk-web` green (the phone's page built over the changed org-protocol).

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`.

**As built** (what C6.2, C6.3 and M4's rig meet):

- Where `sheetOffered` holds: the attention feed's snapshot is `{ items, silent }` and each change `{ appSessionId, items, silent }` (`silent`: of the items given, those the machine holds silent); the `sheet` feed's snapshot is `{ sessions: [{ session, summary }] }` and each change `{ session, summary | null }`. Elsewhere the attention bodies are today's. A stream ended `behind` means "open again"; the `sheet` feed answered `not-offered` means the endpoint withholds the sheet. `SHEET_ROWS` (`offers.ts`) is the five rows the table drops while `rl2.sheet` is withheld, a list apart from `SHEET_ENDPOINT_ONLY`, which C6.2 empties while the other stays. `RL2_PROTOCOL.minor` is 19.
- A sheet announcement or an attention change works out its own session alone, and re-checks a queued output only where it names that session; a change of access, a new head, the binding hints and the snapshot's read re-check every session. An attention change confined to sheets the device holds nothing of (the group's list, silent flags included, the same once their items are dropped) is deferred only while it cannot be judged, and never republishes or ends what the device holds; an item withheld in a group holds back nothing judged beside it, and only a held item that cannot be judged holds a group's publication back. A session deferred by a full re-check stays on the retry list (`unheld`). An announcement that arrives while a snapshot waits is kept and worked out after it; a waiting sheet change is replaced by the latest summary under the same `seq`, held to the backlog bound like a new one.
- A change is due only when what the device would get differs, as JSON, from what it holds (the silent ids included where both listed), so a freshly parsed unchanged copy and a hidden sheet's change send nothing. A change taken back before it left gives its `seq` back. An app session whose items are all sheet items is never placed.
- Both feeds have one retry entry point on the subscriptions' re-check backoff (`Deferral`): it prepares a missing check, asks `sheet.session {}` while the bindings cannot be read (a load trigger), and otherwise works out what is due again; a stale ask, left from ranks read before, settles the feed but never replaces the current check. A spine that cannot answer `sheet.session` at all (the sub-harness's machine) gets a check built over the ranks, which reads readiness at every call and so recovers. The attention feed builds its check over the ranks it cuts with; `attention.list` answers a ranks move as today, `unavailable`.
- `test/support/sheet-device.ts`: `SheetDevice(device, channel, machineRef)`; `offered` reads the endpoint's `h2` (`sheetOffered`), and `regardless = true` sends past it; `call`, `put`, `subscribe(sub = 'sheet', credit)`, `credit`, `feed(sub)` with its `snapshots`, `changes` and `ended`; `sent` counts what left. Queries are not gated (they are not sheet requests). The sub-harness takes an optional `sheetBindings`.
- The sealed-channel A6 cases by a share stay green with the take predicate broken, since a share change reaches the queued output through the subscriptions' access re-check first: the take predicate's proof is the stand-in cases that move a binding with no event.

**As built: the spine under a subscription** (facts C6.3's author reads here; the coordinator's ruling of 2026-11-29 puts a device with no open channel in C6.3, with the count and the push, Y3):

- An open channel keeps a loaded spine loaded. Every open remote channel takes a standing hold (`src/endpoint/channels.ts`, `hold('channel', true)`); the daemon counts standing holds, and its quiet needs none (`src/mawsd/clocks.ts`, `quiet()`); the spine is released only while loaded, quiet and with no session working (`src/mawsd/spine-seam.ts`, `evaluate`). A subscription lives on a channel, so nothing releases the spine under one.
- A subscription's opening loads a cold spine: its first reads (`attention.snapshot` or `attention.list`, `sheet.session`, `sheet.list`) are machine commands, which the services front loads the spine for (`src/mawsd/front.ts`, `ensure('command')`). The sheet service's first scan announces every record on disk, so a question asked while the spine was cold is in the snapshot.
- "Not ready" still happens under a live subscription in five ways: a load in progress; a release already under way when the channel opened (requests wait for cold, then load again); a refusal while another process holds the spine's lock (a load is tried again at a trigger, at most once a minute); a yield to an older app; an index fault. The bindings are read from `spine.root()`, which loads nothing; so a deferred sheet item's retry asks `sheet.session {}` while the bindings are not ready, which makes each retry a load trigger under the same backoff (§P7).
- Nothing outside the spine watches the sheet's records: the spine's sheet service watches them (`watchTree`, `src/services/sheet/service.ts`), and no watcher in `src/mawsd` looks at the sminos home. Engine-host events wake a cold spine, but a terminal session sends nothing through the engine host. So a device whose channel has closed lets the daemon go quiet and the spine be released, and a terminal session's question then waits for that device's next opening, whose snapshot shows it. That is C6.3's, not built here.
- No suite opens a channel, waits past the quiet period and checks that the spine stayed loaded; M4's live run does (its step 6a).

### M4 — Live on a Mac, the acceptance as written, the record

**At its end.** On one Mac, a scratch native device has read a real terminal session's sheet through a scratch endpoint, fetched a reference's body, sent an answer that the session's agent received, and sent it again under a new operation id without the agent receiving it twice; the sizes and times are written here. Every clause of the table above has its evidence named.

**Touches.** New: the rig, `test/live/sheet-remote.live.test.ts`, in the `live` project of `vitest.config.ts` (which exists only under `MAWS_LIVE=1`, so no gate runs it; if that project's setup assumes what this rig lacks, the rig takes a config of its own beside it, as C4's `apps/sheet-page/live.config.ts` does). This document's Progress, its "As run" table under Concrete Steps, and its retrospective. `docs/tech-debt-tracker.md` for a limit accepted.

**Interfaces.** Consumes everything of M1 to M3, as landed.

**Decisions.**

- **One daemon, launched once, sharing the terminal's homes.** It is C4's `Daemon` (`apps/sheet-page/e2e/live.ts`), started over C4's scratch (`writeScratch`: one root holding the home, the sminos home, the configuration home, the project and the profile, which the terminal's environment names too), so the record the session writes is the one this daemon's service reads and the door it runs is the real `sminos` (`MAWS_SMINOS_CLI`, which `Daemon` already sets from the scratch). What makes it an enrolled endpoint is added to that one launch as `Daemon.start`'s `extra` environment, copied from what `startRemoteScene` (`e2e/support/remote-scene.ts`) gives its machine B: the direct listener on loopback (`MAWS_ENDPOINT_DIRECT`, `MAWS_ENDPOINT_PORT`), the fake tailnet table's preload (as `NODE_OPTIONS=--require <the preload>`, since `Daemon` passes no Node flags), and the local org's hub. `startProfileDaemon` is not used: it would be a second daemon with homes of its own. Should that scene's environment set `MAWS_E2E=1`, the door is still found, since `locate.ts` reads `MAWS_SMINOS_CLI` first.
- **The page's registration stays alive for the whole run.** A terminal session takes the sheet only while a surface that suits is registered and alive (the parent's §7), and the surface here is this daemon's own local page (`Daemon` sets `MAWS_SHEET_PAGE` and its port). So the daemon is started before the terminal, is never restarted during the run, and step 2 checks the registration before the session is asked anything.
- **The org** is `startLocalOrg` (`e2e/support/local-org.ts`): the daemon enrolls with its own code on its command line's standard input, as machine B does, and the admin lists it. C4's `Daemon.cli` takes arguments alone and answers `{ code, out, err }`, so the rig adds one function beside it for this: it runs the scratch profile's `mawsd` command under the daemon's own environment (which `Daemon` exposes for it) with a string on standard input, and answers `{ status, stdout, stderr }`, the shape `ProfileDaemon.cli` has and the enrolment's code reads. It has one member, its admin. The device is a `TestDevice` that lists `rl2.sheet`, listed by `listDevice` among that member's devices, dialled with `test/endpoint/carriers.ts`' `dialDirect`, and driven through `test/support/sheet-device.ts`.
- **sminos's record of the session** is stated by `startFakeSminos` (`e2e/support/fake-sminos.ts`) on the scratch RL10 socket: the real session's id, lane A, with the owners the step needs. No sminos daemon runs in the scratch, so nothing else speaks on that socket.
- **A caller below the floor is the same member after a record change**, since the org has one member. The fake sminos restates the session as owned by another member id. Its member frame says no access (`e2e/support/fake-sminos.ts` states owners and nothing of access), so the session is `listed`, the default, and the device's member then holds `list` on it: listed and not viewed, the rank below the floor that exists today. Owning the machine adds nothing: the record's owners do not name `@machine`.
- **The door's readiness is waited for, not assumed.** The first view of an answerable sheet starts the door's location behind its answer; step 4 reads the view until its `door` is `{ known: true, available: true }`, within 30 seconds, before anything is timed or sent.
- **The spine stays loaded under an open channel** (the claim of M3's "As built" no suite shows). The daemon is started with `MAWS_SPINE_QUIET_MS=5000` in its `extra` environment (the measured scene's quiet period), so step 6a's wait past quiet costs seconds, not the daemon's idle time.
- **Times.** Each read (the view, the body) is made three times and the median written. The put and its resend are each made once and written as one observation, to `ack` and to `done`: a put cannot be repeated without changing the record.
- A MAWS-run session is not part of the live run: its delivery is the parent's C5's, and the composite lets C6.2 and C6.3 check it live. The suites of M2 and M3 cover that kind against the stand-in door.

**Does not touch.** The owner's profile, home, sminos home or org; any machine but the one it runs on.

**Proves.** A17. The steps and what each must show are Concrete Steps.

**Gate.** Class 1a on the head the run names; the live run itself by hand.

## Concrete Steps

Working directory: the worktree's root. A gate tests the committed head.

**M1.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page,e2e:transcript

While iterating, one file at a time, for example `pnpm vitest run src/shared/sheet/view.test.ts`. After the registry changes: `pnpm wire:manifest`, then `MAWS_ROUTES_WRITE=1 pnpm vitest run src/shared/ipc/routes.test.ts`, and the three pinned files are committed with the change. Expect `GREEN <run-url>`; a `FAIL` names the gate and its log.

**M2 and M3.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote,e2e:lane-a,e2e:desk-web

For M3's first test, before `attention-feed.ts` is edited: `pnpm vitest run test/endpoint/attention-feed.test.ts -t "terminal session"` fails with the item absent from the subscriber's messages; after the edit it passes.

**The landing.** One pull request for M1 to M3, reviewed at the high rung, with `--gates all` on its head.

**M4.** On a Mac, under the load rule, with the tree built from the landing's head (`pnpm install && pnpm build`) and `<doperpowers>` a checkout whose sminos has the sheet and `sminos sheet surfaces`: the set's pin in `test/fixtures/sheet/PROVENANCE.md` (`2594002a`) has no `surfaces`, so step 2 needs `f89c328d` (doperpowers pull request #642, the revision C4's live run used), which publishes the same `sminos/types/sheet` tree.

    SHEET_LIVE_DOPERPOWERS=<doperpowers> SHEET_LIVE_OUT=/tmp/<a new directory> SHEET_LIVE_PORT=47592 \
    [SHEET_LIVE_CLAUDE=<the terminal's claude>] [SHEET_LIVE_MODEL=haiku] [SHEET_LIVE_BUDGET=1.00] \
    ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
      MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-remote.live.test.ts

1. The org starts. The one daemon starts over the scratch, enrolls and is listed; `mawsd status --json` reads its endpoint enrolled and its page listening. The device's channel opens and the endpoint's `h2` lists `rl2.sheet`.
2. `<doperpowers>/sminos/bin/sminos sheet surfaces`, under the scratch's environment, lists one surface, the daemon's page, `local`, `alive`. Go on only if it does. It is read again after step 9 and still reads alive.
3. A terminal session in the scratch project, started as C4's rig starts one (the checkout's plugin, function hooks and the sheet's setting on), is asked to put three questions on its sheet in one call, one of them referencing the project's README. The record exists under the scratch's sminos home and holds three open questions; the terminal's line shows the sheet's link.
4. The fake sminos states the session as a lane A member owned by the org's admin. The device subscribes to the `sheet` feed: the snapshot holds one summary, `open: 3`. `sheet.view { session }` is read until its `door` is available; then, three times: one page, `pages: 1`, three `open` items in the record's order. Its size and median time are noted.
5. `sheet.body { session, of: { ref } }` for the README's reference, three times: `kind: 'text'`, the text the file held when it was asked. Its size and median time are noted.
6. One act, `sheet.put`, answering the first question, its line saying `by: 'page'`: `ack accepted`, then `done` whose result's entry for the key reads `applied`. The inbox's line reads `by: 'maws'`. The feed tells `open: 2`. The agent's next message quotes the answer. `sheet.lookup { session, keys: [the key], ids: [the question] }` answers the key `accepted` or `delivered` and the question closed `answered`. The times to `ack` and to `done` are noted, one observation each.
6a. With the device's channel open and nothing asked, wait 15 seconds (three quiet periods). `mawsd status --json` still reads the spine loaded. Then the terminal's agent is asked to put one more question on its sheet (through the real door), and the device's `sheet` feed tells the summary's `open` count moved, with no request sent by the device meanwhile.
7. The same lines, under the same keys, in an act with a new operation id: `ack accepted`, then `done`, the entry for the key carrying its standing verdict. The record's `closed` entry for the question is unchanged, the transcript holds one delivery of the answer, and the agent is told nothing more. The size of its `done` and the times to `ack` and to `done` are noted, one observation each.
8. The fake sminos restates the session as another member's, which leaves the device's member holding `list` on it. The device's feed tells `{ session, summary: null }`; `sheet.view` is `grade`; a new subscription's snapshot is empty. The fake sminos then restates it as the admin's, and the feed tells the summary again.
9. The terminal is closed. `sheet.put` answering the second question: `done`, its entry `queued`; `sheet.view` shows it queued on the question.
10. Everything is stopped; no process names the scratch.

**As run** (filled by M4):

| step | size (bytes) | time (ms) | on which head |
|---|---|---|---|
| 4 · the view (median of three) | 1,924 | 1.6 | `3d0eaaeee` |
| 5 · the body (median of three) | 230 | 1.0 | `3d0eaaeee` |
| 6 · the put, to `ack` (one observation) | 62 | 23.3 | `3d0eaaeee` |
| 6 · the put, to `done` (one observation) | 234 | 495.4 | `3d0eaaeee` |
| 7 · the resend, to `ack` (one observation) | 62 | 9.5 | `3d0eaaeee` |
| 7 · the resend, to `done` (one observation) | 234 | 530.2 | `3d0eaaeee` |

A size is the UTF-8 length of the channel message as JSON before sealing; a time is from the device's send to the message's arrival. The view's size is the model's three questions' and varies by run. Step 7's `done` carried the entry `applied` with the first put's verdict time; `closed.q1` was unchanged, the transcript held one delivery, and the agent took no new turn. Step 6a: after 15 seconds with the channel open and nothing asked, the spine was loaded with the same `loadedAt` and no release logged, and the agent's fourth question was told on the feed with no request sent.

**As run, how the rig differs from the Decisions above** (each a means, the scene unchanged): the org is the Miniflare hub in process with the admin's own root device, as `test/endpoint/process-endpoint.test.ts` makes it, since `startLocalOrg` is a Playwright module; the rig sends the machine's presence and no log-plane hello, which that hub refuses and nothing here reads; the device answers the endpoint's pings, which close a silent channel after about 15 seconds; the daemon's detached engine-host supervisor is ended by its lock after the daemon stops, as `process-endpoint.test.ts` ends it; and the budget is the rig's own guard (it stops before a model step past 85% of US$0.30), since the engine's `--max-budget-usd` holds only with `--print`. `tsconfig.node.json` includes `apps/sheet-page/e2e/live.ts`, and the endpoint import rule exempts the rig as it exempts `process-endpoint.test.ts`.

## Outcomes & Retrospective

**M1 to M3 (2026-11-29, before the landing).** A device on another machine can now read a session's sheet as pages of a view, look up keys and closed questions, fetch a reference's body, list the sheets it views, put lines under an act, and follow the `sheet` feed and the attention feed's sheet items, for a terminal session and a MAWS-run session alike; the phone's class is offered none of it, and the app sends none of it until C6.2. Every acceptance clause but A17 is proven by a suite named in the milestones' Proves lists; A17 is M4's.

What went as planned: the shapes, the wire (additions only, `WIRE_MINOR` 67, `RL2_PROTOCOL.minor` 19), the resolver as one target rule over one pure function, the act's claim fields, and the synchronous read of the binding in the step of every hand-over (N5), which held through every review.

What the reviews found, and what it says about the design: almost every finding past M1 was one shape, the composite's §2 sentence that nothing below the floor may depend on a sheet the caller cannot view, broken on a path the document had not enumerated: a binding read that throws after readiness, a machine read that rejects, a list row whose read fails, a refusal the gate reaches past the floor, the time an unplaced id takes, a hidden item's place in a map's insertion order, a hidden sheet's change re-cutting a group the device holds. The document named four such places (N23); the build found about a dozen more. Each fix was local, but the class is open-ended, and C6.3 widens the same surface: its author should expect to walk every publication path, refusals and failures included, against that sentence rather than trust a list. Two rulings came out of it and are in the composite: in an output naming several sessions only readiness fails the whole answer, a row that cannot be judged is withheld; and an index outage touches sheet items alone.

What the document got wrong about the codebase, fixed in place: no `SHEET_PUT_BUDGET_MS` was needed (nothing bounds a machine command by time); `isAction` drops an `action.session` without a `context`; four pins the Touches lists did not name meet every registry change; the order of sessions on the wire reaches main's notifier, so a remedy had to keep master's chronology (§P7). The spine stays loaded under an open channel, but nothing outside it watches the sheet's records, so a device with no open channel misses a terminal session's question until it reconnects: C6.3's, by the coordinator's ruling.

Cost: three milestones, two fix rounds each for M2 and M3, a branch review of three reads; every gate on GitHub Actions, nothing run on the authoring machine.

**M4 (2026-11-29).** A17 holds live: on a second Mac, a scratch native device read a real terminal session's sheet through a scratch endpoint (one page, 1,924 bytes, 1.6 ms), fetched a reference's body, sent an answer the agent received and quoted, and sent it again under a new operation id, which the door answered from its standing verdict without a second delivery; the spine stayed loaded under the open channel and a question put through the real door reached the feed unasked. No defect was found in shipped code; the four attempts' failures were the rig's own (the fixtures' pin of doperpowers predates `sminos sheet surfaces`; a device that does not answer pings is closed after about 15 seconds). That last fact holds for `test/support/sheet-device.ts` too: a suite that holds a channel idle longer is closed by the endpoint, which C6.2's and C6.3's suites should know.

## For the composite's writer

State, like Progress: each sentence of the composite, read at the parent pin, that this child's work makes false or incomplete, with the replacement proposed.

None open. The five entries written against `1808077d4` (the synchronous read of the binding in §2; an older app holding the spine; the view's door in §3; Y1's reads of the spine; §4's stub of a pending outcome) were taken by the composite's writer at `6adb5c54f`.

**What C6.2 finds here** (no sentence changes): `SHEET_ENDPOINT_ONLY` (`src/endpoint/offers.ts`) and its case in `test/lane-b/offer-coverage.test.ts`, which it empties as its adapter takes each name; `sheetOffered`; `takePage`, `modelOfView` and `SheetTooLarge` for its store, and `RemoteSheetBodySchema` for a body, which it must not read through the registry's `sheet.body` schema; `test/support/sheet-device.ts`; the attention feed's two bodies for a channel where both listed.

**What C6.3 finds here:** the class's names in `WEB_CARDS` and `QUERYABLE_BY_WEB_CARDS` and its rule in `#asPending` (`src/endpoint/authorize.ts`), none edited; `admitPut`'s `web-cards` branch (`src/services/sheet/remote.ts`), called before the door with the class, the session and the lines; `byOf`, which already answers `desk`; `HandlerOp.clientClass`, set for every machine act; `viewItems` and `cutPages` as two functions, for the phone's part; and `prepareSheetStanding` with §P6's hand-over, which its sheet part on the `cards` subscription is held to as any publication is.
