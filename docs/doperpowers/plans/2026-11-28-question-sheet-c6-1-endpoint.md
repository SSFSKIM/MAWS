# Question sheet, C6.1 — the endpoint carries the sheet: execution (2026-11-28)

> **Composite:** `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child **C6.1** (The endpoint carries the sheet). **Parent pin:** `4f231cfd7` (branch `question-sheet-c6-1`, cut from MAWS master `da931831a` plus the composite's commits). **Ticket:** MAWS board #871, under #600. The child's section in the composite ("### C6.1: The endpoint carries the sheet") is its spec. The composite's sections 1 to 4 are its design, binding where marked: the carrier (§1), the one resolver and the `by` stamp (§2), the view of what can be acted on (§4). It owns the contracts Y1 and Y2 and fixes their shapes here. The composite's parent, `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, is read for its §3, §4, §8 and its contracts X1, X2 and X5. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Written against:** the worktree at `4f231cfd7`; every fact below about what exists was read there, and each names its file and symbol. The parent's C5 is being built beside this child on branch `question-sheet-c5`; the files the two share are listed under "Constraints on every milestone".
>
> **Read before M1:** the composite whole; C3's plan `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md` (its "Words", S5 to S7, S15, §B to §E, §G); the opening comments of `src/endpoint/authorize.ts`, `targets.ts`, `calls.ts`, `actions.ts`, `queries.ts` and `attention-feed.ts`, which are the endpoint's design in the place it is built.

After this child, a device that may view a session on another machine can read that session's question sheet through the machine's endpoint, fetch a reference's body, and follow the sheet as it changes; a device that may converse with the session can answer, dismiss and take back. It holds for a terminal session and for a MAWS-run session, running or stopped, because both are read from the same record by the same service and written through the same door. The session is named by its engine session id, and one rule decides whose it is.

Nobody sees a change until a device asks. The MAWS app asks for none of this until C6.2 and the phone until C6.3, so this child is proven with test devices over the sealed channel and, once, live on a Mac with a scratch device against a real record and the real door. The phone's device class is offered none of it here.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-28) This document written against the worktree at `4f231cfd7`.
- [ ] The document's buildability review (its one round).
- [ ] M1 — The shapes, the wire and the service's remote side.
- [ ] M2 — The resolver, the rows, the act and its query.
- [ ] M3 — The `sheet` feed, the attention feed's placement and silence, the capability.
- [ ] The branch review (high rung) and the landing (M1 to M3, one pull request).
- [ ] M4 — Live on a Mac, the acceptance as written, the record.

## Words this document adds

The composite's parent defines terminal session, MAWS-run session, sheet, question, asker, surface and the record's parts. C2's plan adds the record (one session's sheet directory) and **the door** (`sminos sheet put`, the one writer's entrance). C3's plan adds the model, the spine, the stand-in door (`test/support/fake-sminos-cli.mjs`) and the surface's memory. Added here:

- **Lane A** and **lane B** are the code's names for the two kinds of session: a terminal session is lane A, a MAWS-run session lane B (`SessionTarget` in `src/endpoint/sources.ts`). The prose says terminal and MAWS-run; a type or a field says the lane.
- **sminos's record** of a session is what the endpoint authorizes by: the owners, access and shares sminos reports for an engine session on RL10 (`SessionRecord`, `RecordSource` in `src/endpoint/sources.ts`; filled by `Members` in `src/endpoint/rl10/members.ts`). It is not the sheet's record. **The index's record** is the spine's `SessionRecord` of an app session (`src/shared/graph/session.ts`), which names the engine session the app session runs now.
- **The resolver** is the composite's one rule from an engine session id to a session and a standing (§P4). **The index word** is what the spine answers the resolver: which app session's record names that engine session now. **A placement** is the resolver's answer: a target a rank is read on, or none.
- **The view** is the composite's remote view: what of a sheet can be acted on, as a sequence of **items** cut into **pages**. **A cut** is one such cutting, named by a digest of all its items. **A stub** stands in a page for an item too large for one. **A lookup** answers what became of named keys and how named questions closed.
- **The claim** is what the endpoint hands the machine's ledger with an act (`machine.op`'s `claim`, `src/shared/ipc/schema/machine.ts`): who asked, verified by the endpoint, never read from the caller's args.
- **A test device** is `TestDevice` of `apps/org-protocol/test-support/test-device.ts`: a device with real keys on a real sealed channel, in a suite's hands.

Interface sections are §P1 to §P9 (the letters A to Z are taken by C3's, C4's and C5's documents). Decisions are N1 to N20 (the charter's are D-, C3's S, C4's T, C5's F, C2's U and K).

## Verification

- This document: the buildability review (the composite's Verification), once.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed before M2 starts and M2 before M3: each consumes the one before.
- The branch: doperpowers:review-code at **high** (the composite's Verification: it widens what crosses the endpoint). One landing, M1 to M3.
- M4 changes no shipped code unless the live run finds a defect; a fix it makes is reviewed at the rung its diff warrants, and at high if it touches `src/endpoint/authorize.ts`, `targets.ts` or `src/services/sheet/remote.ts`.

## Constraints on every milestone

**Binding inheritance.**

- The engine is unmodified (charter D-1). Nothing here touches it.
- The composite's §1: a sheet is read and written on another machine through that machine's endpoint and its spine's sheet service. No second reader of a record and no second path to the door (the parent's X5 and X2): every read here is the model `SheetService.read` verified, every write `SheetService.put`.
- The composite's §2: every remote path places a session through the resolver (§P4), and no path ranks a caller by another engine session's placement. A caller cannot choose `by`: the machine side stamps it from the claim.
- The composite's §4: no remote caller is sent the model. `sheet.read` is offered to none and answers a remote context nothing (N13).
- The phone's device class (`web-cards`) gains nothing: `WEB_CARDS`, `QUERYABLE_BY_WEB_CARDS` and `#asPending` in `src/endpoint/authorize.ts` are not edited, and a claim of that class is refused at the machine side too (N10). C6.3 adds the class on what lands here; the seams it needs are listed in the last section.
- Nothing in use changes. With no device asking for the sheet, every existing suite's behaviour is the same. Each milestone's "Proves" says which suites show it, and which existing tests it had to edit and why.

**The repository's rules** (`CLAUDE.md`).

- Gates run on GitHub Actions: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` is class 1a; an Electron e2e group is `--gates e2e:<group>`; a call naming no gates is refused. Nothing is installed, built or run on the authoring machine but one focused test file while iterating. M4's live steps run by hand on a Mac under the load rule.
- Light theme is the default; components use tokens only. The two component changes (§P9) add no colour and no size of their own. Copy lives in `src/renderer/src/sheet/copy.ts` and follows the word cut's rules.
- The wire's rules: a change of a registry schema moves `WIRE_MINOR` (`src/shared/ipc/wire.ts`) by one over whatever master holds at the merge, and the pinned `wire-manifest.json`, `wire-fingerprint.json` and `routes.json` are regenerated (`pnpm wire:manifest`; `routes.json` by its own test under `MAWS_ROUTES_WRITE=1`). All of this child's registry changes are in M1, so the wire moves once.
- RL2's rules (`src/endpoint/capabilities.ts`): an addition to what crosses the channel is a capability in the endpoint's `h2` and moves `RL2_PROTOCOL.minor` (`apps/org-protocol/src/channel.ts`); a peer checks the capability, never the minor. This child's is in M3 (§P8).
- **Both repositories are public.** No file, test, fixture, document or commit message carries a path under a person's home, a machine's name or an account. Fixtures use invented names and text. The pinned set under `test/fixtures/sheet/set/` is never edited: a test that needs another record builds it in a temporary directory (`test/support/sheet-records.ts`).

**Files shared with the parent's C5** (branch `question-sheet-c5`, read at `51ad0d485`). C5 edits `src/services/sheet/service.ts`, `src/services/spine-root.ts`, `src/shared/sheet/model.ts`, `src/shared/sheet/read.ts`, `src/shared/ipc/wire.ts` and the three pinned wire files, and adds `src/services/sheet/owed.ts`. This child keeps its service code in a new file, `src/services/sheet/remote.ts`, and its shared code in a new file, `src/shared/sheet/view.ts`. In the shared files it changes only: in `service.ts`, the body of `registerSheet`; in `spine-root.ts`, one dependency handed to the sheet's registration and one line in the attention service's registration; in `model.ts`, one variant of `SheetBodySchema`; in `wire.ts`, the minor and its note. Whichever of the two lands second merges master first and regenerates the pinned wire files.

**Facts of the code at the pin.**

- **A request is decided by one function.** `Authorizer.authorize` (`src/endpoint/authorize.ts`) takes every `call`, `act`, `query` and `sub` through eight steps: the offer row (`OFFERS`, `offers.ts`), the grade, the class, the target and the caller's rank at the floor, the by-effect rule (`BY_EFFECT`, `by-effect.ts`), policy, the class's own rule, presence. A decision carries `stands()`, which says later, synchronously, whether the records, the head and the policy it read still stand; the gate hands a call `again`, which decides it once more (`Granted`, `gate.ts`).
- **A target rule reads the session from the input.** `resolveTarget` (`targets.ts`) has eight rules (`TargetRule`, `offers.ts`). `session` places any id as lane A with no read. `appSessionId` (`laneB`) reads the index's record (`session.get`) and the engine host's live row. `record` and `each-session` place by the index's record alone and never wake the engine host (`placeRecorded`, `recordedPlacement`).
- **A rank is read on sminos's record.** `Reads.record` and `SessionRanks.holds` both go through `recordOf` in `authorize.ts`: the source's record of the target, or, for a lane B target the source holds nothing of and whose app session was never handed off (`RecordSource.handedOff`), a record whose one owner is the spawner the index's record names (`launchedBy`). `Members.record` answers null when the member's lane is not the target's, and for a lane B target marks the app session handed off before it answers (`#placed`).
- **The index binds an engine session id to at most one record.** `bindRow` (`src/services/index/sessions.ts`) refuses a second holder. At a `/clear` the app session's record takes the new id, and "the old transcript … stays in the index as a record of its own": discovery makes a fresh record, with a fresh app id and no `launchedBy`, for the old id. `getByEngineId` reads the one row. No wire command reads by engine id; the sheet service gets the join through its dependency `sessionOf` (`src/services/spine-root.ts`).
- **A machine act ends in the spine's ledger.** `Actions.#execute` (`actions.ts`) sends a `machine` row's act as `machine.op {opId, opCreated, claim: {member, device, fingerprint, target?}, name, input, action?}`; only an artifact act sends a `target`. `machineOps().op` (`src/services/machine-ops.ts`) stores the claim's `target`, else the input's `appSessionId`, else null; a known `opId` answers what the ledger holds and runs nothing; the handler gets the claim as `HandlerContext.op` (`HandlerOp`, `src/shared/ipc/client.ts`). A query reads the stored target back (`Queries.#ledger`, `queries.ts`) and is authorized over it (`Authorizer.#query`): the stored member, still holding `view`. `OpTargetSchema` (`src/shared/ipc/schema/host.ts`) admits only `artifact:<uuid>`.
- **A handler knows a request came through the endpoint.** `mawsd`'s services front sets `HandlerContext.remote` for the endpoint's dispatch alone, never from a request's args (`src/mawsd/front.ts`). The endpoint and the spine are one build in one process (`actions.ts`, its note on P5 O7 M4), so a field the endpoint adds to `machine.op` is one the spine reads.
- **The sheet service** (`createSheetService`, `src/services/sheet/service.ts`): `read` verifies and answers the model, and locates the door when something is answerable; `put` refuses more than `SEND_MAX_LINES` (50) or a line `lineError` refuses, then runs the door under one budget; `body` resolves a reference, an upload or a text file against the record (`files.ts`: at most 16 MiB, `gone` otherwise); `list` answers every record's summary. `registerSheet` stamps `by: 'maws'` on every line whoever called. An announcement goes on every move of a record's mark (`seq`, the inbox's length, the count of queued lines) and of its join to the index, and at a move of the door's state (`announceDoor`): so `seq` alone does not name a state of the model.
- **What a model holds.** `modelOf` (`src/shared/sheet/read.ts`): `open` in the record's order with `queued` on each, `hidden`, `pending`, `sent` (every key with a verdict, for the record's life, then the queued lines in inbox order) and `closed` (every closed question, for the record's life). A pending outcome's strings are cut (`bounded`); an open question's are not, and an imported one has no bound at all.
- **A call's result is bounded once.** `Calls.execute` (`calls.ts`) answers `too-large` when the encoded output passes `MESSAGE_MAX_BYTES - 1024` (4 MiB less 1 KiB). A subscription's snapshot is cut into pages by the subscription itself (`Subscription.snap`, `subscriptions.ts`), and an `ev` over the bound is sent as `{omitted: 'too-large'}`.
- **The attention feed** (`AttentionFeeds`, `attention-feed.ts`) reads `attention.list`, keeps each app session's items, places each app session by `placeRecorded`, and queues one output at a time so that nothing leaves under rights that moved. It sends `{appSessionId, items}` and drops the local event's `silent` (`attention.changed`, `src/shared/ipc/schema/attention.ts`). The attention service keeps what is silent for its life (`restoredIds`, `silentOf`, `src/services/attention/service.ts`), so the silence of a list can be asked at any time.
- **A terminal session's sheet items are dropped by that feed today.** `feedSheetItems` (`src/services/sheet/attention.ts`) lists a record's items under the app session the index joins it to, a terminal session's too. The feed places that app session as lane B; sminos's record of a terminal session is lane A; `Members.record` answers null; nobody views it. Read from the code, and M3's first test shows it on master.
- **What main reads of that feed.** `remote-attention.ts` (`src/main/lane-b/`) reads a snapshot only as an array and each change through the `attention.changed` schema, which already allows `silent`. `DEVICE_CAPABILITIES` (`src/main/machines/remote/capabilities.ts`) is what the app lists; `dispatchOverLink` (`dispatch.ts`) sends only a command graded plainly `list` or `view`.
- **A feed is a name in three places.** `MACHINE_FEEDS` in `apps/org-protocol/src/messages.ts` (an endpoint that does not know a feed's name reads the `sub` as malformed and closes the channel), `OFFERS.feeds`, and `PlaneFeeds.open` (`plane-feeds.ts`). A machine feed is admitted at `list` for any member and refused to a `web-cards` device (`Authorizer.#sub`). A channel says what its device listed (`RemoteChannel.capabilities`, `channels.ts`), and the endpoint can withhold a capability of its own for a scene (`MAWS_E2E_ENDPOINT_WITHOUT`, `endpoint.ts`).
- **The suites' harness.** `test/endpoint/grades.test.ts` starts an enrolled endpoint over `fakeServices` and dials it with test devices; its record source is a fake handed in as `EndpointOptions.authorization.records`, which replaces RL10's members for the authorizer. It holds a section, "the sheet, refused to every remote caller until C6", and `test/endpoint/by-effect.test.ts` pins the five `NO_RULE` rows: both are C3's markers for this child to replace.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section.

**The resolver and who may**

- **N1 · The resolver is a target rule, `sheet`, and one pure function under it** (§P4). The rule sits among `resolveTarget`'s rules so the eight steps run unchanged over its answer; the function, `sheetPlacement`, is what every other path calls (the list's cut, both feeds, a query), so the five cannot differ. It lives in `src/endpoint/targets.ts` beside the rules it replaces for the sheet.
- **N2 · A session's kind is sminos's word, read from the record source.** A session is a terminal session exactly when the source holds a lane A record for its id (`records.record({lane: 'A', session})`). Anything else takes the MAWS-run path, where a rank exists only through a lane B record or the spawner's bridge. No new interface on `Members`: a suite's fake source governs the resolver as it governs every decision. The index cannot say the kind: it holds a record for both, and a stopped session's holder is `none` for both.
- **N3 · For the MAWS-run path the index says which app session names the id now, through one new spine read, `sheet.session`** (§P2). The alternatives lost: `session.list` reads every record for one id; `sheet.list`'s summary carries the app session and not the spawner; RL10's join (`Members.appSessionId`) holds nothing before hand-off, which is when the spawner's bridge needs it. The read never touches the engine host, so a sheet read never wakes a parked one.
- **N4 · The index word is read for every id, whatever the kind.** A terminal session needs none of it, but a read made for some ids and not others would tell a caller below the floor, by time, which kind an id is (the rule `targets.ts` states for `laneB`: what placement answers before a rank is read is the same for every id).
- **N5 · A stale index word is harmless, so the sheet keeps no book of placements.** The `each-session` cut and the attention feed hold a caller to every placement they heard, because an app session's placement can move to an engine session the caller holds nothing on. The resolver's answer always ranks the caller on the named engine session's own record of sminos, or on the spawner of the app session that ran it; a word read a moment early can only name that same engine session. So a call places once, and a feed keeps the latest word per session and reads it again when the spine says the join moved. What must be fresh is the rank, and that is read synchronously in the step an answer leaves.
- **N6 · The grades.** The view, a lookup and a body take `view`; a put takes `converse` whatever its lines say (the composite's §3). `sheet.view` and `sheet.lookup` are graded by effect with a rule, as `sheet.body` and `sheet.put` are, and not plainly `view`: `dispatchOverLink` sends a plainly graded command over any link, and the app must ask an endpoint for nothing of the sheet until C6.2's adapter checks the capability first.
- **N7 · A put asks no step-up beyond what its grade asks.** `stepUpRequired` (`step-up.ts`) asks none of a native device for a `converse` act, which is what `sminos.answer` gets today; nothing is added to it.

**The act**

- **N8 · A sheet act's stored target is `sheet:<engine session id>`, set by the endpoint in the claim.** The endpoint resolved it, as it resolves an artifact's; the spine does not derive it from the input. It is the engine session id and not the app session's, so a later query is ranked on that engine session's own record and never on whatever the app session runs by then. Its cost is stated: after a `/clear` the old id may place nowhere, and a query of an act on it is refused `grade`.
- **N9 · The device class rides in the claim, for every machine act.** `claim.clientClass` is the channel's class as the handshake verified it. `machine.op` hands it to the handler (`HandlerOp.clientClass`) and does not store it: a replayed operation runs nothing, and a query is ranked by the asking channel's own class. One rule for every row, so C6.3 changes nothing here.
- **N10 · `by` is `maws` for a native device and `desk` for the phone's class (`byOf`), and a claim that is not a native device's is refused before the door** (`admitPut`). A remote put with no claim is refused: only a claimed act writes. The refusal of the phone's class at the machine side is the seam C6.3 fills with its own check; until then it fails closed beside the endpoint's own `class` refusal.
- **N11 · `sheet.upload` is not offered** (the composite's §3, as recommended to the owner). Its row keeps `NO_RULE`. Were the owner to ask for it, it is a further milestone of this document, not a change to M1 to M3.

**The view and size**

- **N12 · The view is a new command, `sheet.view`, and its lookups another, `sheet.lookup`.** A form of `sheet.read`'s input would make every local reader parse a union for a shape it never asks for, and would leave the command that answers the whole model one input field away from a remote caller. `sheet.read` keeps one meaning and no offer row.
- **N13 · `sheet.read` and `sheet.upload` answer a remote context nothing.** The absence of a row is the rule; this is the second lock on the composite's binding sentence, at the boundary where C4's page server also calls, and a test asks both with `remote: true`.
- **N14 · A view is the model without its history, as items in one order, cut by encoded size** (§P1). Pending outcomes, then hidden questions, then queued lines, then open questions, each collection in the model's order. A page holds at most `SHEET_VIEW_PAGE_BYTES` (512 KiB) of items: well inside the channel's 4 MiB, and inside the 1 MiB of credit the phone's cards subscription gives, so C6.3 can send the same pages. A real sheet is one page.
- **N15 · A cut is named by a digest of its items, not by `seq`.** A queued line, a retraction and a reference's `changed` move the view without moving `seq`. Each page says its cut and how many pages the cut has; a surface holds a view only when it holds every page of one cut, and reads again from page 0 when a page names another.
- **N16 · A stub is a question the components can draw.** An open question whose item is too large for a page is sent as its id, revision, header and the few fields a card's frame needs, marked `tooLarge`, with no text, options or references. A surface puts it in the model as a question, and `QuestionCard` draws its header and "Too large to show on this device." with no control. So its place among the cards is kept and no surface writes a second card. Its answer is given in the session's terminal (`sminos sheet`).
- **N17 · A body is judged at the endpoint.** `Calls` already measures every result against the channel's bound; for `sheet.body` it answers `{kind: 'too-large'}` in place of the error. The service does not learn the channel's size, and C4's page server, which calls the service in process, never meets the answer.
- **N18 · A remote list and the feed's snapshot hold only sheets with something on them** (an open, queued, pending or hidden count above zero, or unreadable). A record is never removed while its session lives, so the whole list grows with a machine's age, and nothing draws a drained sheet. A sheet that drains is still told once, as a change.

**The feeds and the capability**

- **N19 · The app does not list `rl2.sheet` in this child.** The endpoint lists it from M3. A device that lists it is sent the attention feed's snapshot in a new shape (§P7), which main cannot read until C6.2 writes its reader; so `DEVICE_CAPABILITIES` gains the name in C6.2, with that reader. Until then only test devices list it.
- **N20 · Everything new that the endpoint sends unasked goes only to a device that listed `rl2.sheet`.** That is the `sheet` feed (a `sub` of it from a device that did not list the name ends `not-offered`), the attention feed's silence, and the attention feed's new cut, a terminal session's sheet items with it. A device that did not list the name is sent the attention feed exactly as master sends it: the same read of the machine, the same cut, the same bytes. Without this the app of today would be shown "Question waiting" rows for terminal sessions on other machines before C6.2 has taught it what they open. For a MAWS-run session the two cuts place a sheet item on the same target (the app session the item is listed under is the one whose record names the item's engine session, which is the resolver's fourth step), so the older cut is the resolver's MAWS-run branch and no path disagrees with it.

## Interfaces and Dependencies

Each section names the milestone that builds it. A later milestone consumes a name only from an earlier one.

### §P1 · The view, in `src/shared/sheet/view.ts` (M1)

Pure: no Node builtin, no DOM (as `read.ts`). Sizes are UTF-8 bytes of `JSON.stringify`, measured with `TextEncoder`.

    export const SHEET_VIEW_PAGE_BYTES = 512 * 1024;   // the most a page's items encode to
    export const SHEET_LOOKUP_MAX = 200;                // the most keys, and the most ids, one lookup names

    export type SheetViewItem =
      | { part: 'pending'; outcome: SheetOutcome }
      | { part: 'hidden'; hidden: { id: string; key: string } }
      | { part: 'sent'; sent: SheetSent }               // a queued line: an entry of the model's `sent` whose state is `queued`
      | { part: 'open'; question: SheetQuestion }       // with `queued` on it where the model has it
      | { part: 'stub'; of: 'open'; question: SheetQuestion }   // N16
      | { part: 'stub'; of: 'pending'; key: string; id: string };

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

    export interface SheetLookup { seq: number; sent: SheetSent[]; closed: Record<string, SheetClosed>; left: { keys: string[]; ids: string[] } }
    export function modelOfView(whole: SheetViewWhole, known?: Pick<SheetLookup, 'sent' | 'closed'>): SheetModel | null;

- `viewItems` gives, in this order: every entry of `model.pending`; every entry of `model.hidden`; every entry of `model.sent` whose `state` is `queued`; every entry of `model.open`. Nothing of `model.closed` and no `sent` entry with a verdict.
- `cutPages` fills a page greedily and never splits an item. An item whose own encoding is over `pageBytes - 4096` is replaced by its stub before it is placed: an open question by `{part: 'stub', of: 'open', question}`, where `question` keeps `id`, `revision`, `handle`, `multiSelect`, `askedAt`, the asker (an agent's name cut to 200 code points), `header` cut to 60 and `callId` cut to 256, has `question: ''`, `options: []`, `references: []`, no `queued`, and carries `tooLarge: true` (`SheetQuestionSchema` is a loose object, so the field passes every reader); a pending outcome by `{part: 'stub', of: 'pending', key, id}`, which `bounded` makes unreachable today and which keeps the function total. It answers at least one page, empty for no items.
- `takePage` is how a surface holds pages (the composite's "a part of a view must never be handed to them as the whole"). A page of the held cut takes its number's place (a page read again replaces the one held, so the door's state is the latest read); a page of another cut starts a new holding when it is page 0 and is dropped otherwise. `whole` is non-null exactly when, after the page is taken, every page of its cut is held; its `door`, `seq` and `exists` are page 0's. A caller that gets `whole: null` keeps the model it shows.
- `modelOfView` answers null where `exists` is false, else a `SheetModel`: `open` from the `open` items and the `open` stubs in their order, `hidden`, `pending` (a pending stub is left out), `sent` as `known.sent` followed by the view's queued entries, `closed` as `known.closed` or `{}`. It is what a remote surface gives the components and `reconcile`.

The schemas of these shapes for the wire are in `view.ts` too (`SheetViewItemSchema`, `SheetViewPageSchema`, `SheetLookupSchema`): a strict object around each record-sourced shape, which stays loose.

**C6.3's seam.** The phone's part is `cutPages` over `viewItems` with each pending outcome's item mapped first (its receipt in place of its text). The two functions are separate for that.

### §P2 · The wire (M1)

`src/shared/ipc/schema/sheet.ts`, its names (`names/sheet.ts`) and grades (`grades/sheet.ts`):

    sheet.view     { session, page?: int ≥ 0 }                         → SheetViewPage
    sheet.lookup   { session, keys?: Key[] ≤ 200, ids?: QuestionId[] ≤ 200 }  → SheetLookup
    sheet.session  { sessions: SheetSessionId[] (1 to 512) }           → { placements: { session, appSessionId, launchedBy?: { member } }[] }
    sheet.body                                                           → SheetBody, which gains { kind: 'too-large' }

`sheet.view` and `sheet.lookup` are graded `{ floor: 'view', byEffect: true }` (N6). `sheet.session` is graded `internal` and joins the main-only names (`MAIN_ONLY_COMMANDS`, `src/shared/ipc/names.ts`; `grades.test.ts` holds that set exactly): only the endpoint asks it, as it asks `machine.op`. Every `owner` is `'machine'`.

`src/shared/ipc/schema/attention.ts`: `attention.snapshot { } → { items: AttentionItem[]; silent: AttentionId[] }`, graded `internal`, main-only: the items `attention.list` answers and, of them, the ids the service holds silent.

`src/shared/ipc/schema/host.ts` and `machine.ts`: `OpTargetSchema` also admits `sheet:` followed by an engine session id in the sheet's form (`SheetSessionIdSchema`'s pattern); `MachineOpInputSchema`'s `claim` gains `clientClass: z.enum(['native-mac', 'web-cards']).optional()`. `HandlerOp` (`src/shared/ipc/client.ts`) gains `readonly clientClass?: 'native-mac' | 'web-cards'`. A test in `test/endpoint` holds the literal pair equal to org-protocol's `DeviceClass`, which `src/shared` does not import.

`WIRE_MINOR` rises by one, its note naming: the sheet's `view`, `lookup` and `session`, the body's `too-large`, `attention.snapshot`, and `machine.op`'s claim's `clientClass` and `sheet:` target.

### §P3 · The service's remote side, `src/services/sheet/remote.ts` (M1)

    export const byOf = (clientClass: 'native-mac' | 'web-cards'): 'maws' | 'desk' => (clientClass === 'web-cards' ? 'desk' : 'maws');
    export function admitPut(clientClass: 'native-mac' | 'web-cards' | undefined, session: string, lines: readonly SheetLine[]): SheetPutResult | null;
    export function viewPage(service: Pick<SheetService, 'read' | 'door'>, session: string, page: number): Promise<SheetViewPage>;
    export function lookup(service: Pick<SheetService, 'read'>, session: string, keys: readonly string[], ids: readonly string[]): Promise<SheetLookup>;
    export function registerSheetRemote(service: SheetService, register: Register, deps: { placementOf(session: string): { appSessionId: string; launchedBy: string | null } | null }): void;

- `viewPage` reads through `service.read` (so the door is located as a local read locates it), cuts with `viewItems` and `cutPages`, and computes `cut` with `node:crypto`. A null model answers `exists: false`. A `page` at or past the cut's `pages` answers that page number with no items and the current `cut` and `pages`: the caller, holding another cut, starts again. `door` is `service.door()`; its `reason` is one of `locate.ts`'s six fixed sentences, none of which holds a path.
- `lookup` reads through `service.read` and answers, of the model's `sent`, the entries whose key is named (a queued one too), and of its `closed`, the entries whose id is named, in the order named, until the answer's encoding would pass `SHEET_VIEW_PAGE_BYTES`; names not answered for that reason are returned in `left`. A name the record does not know is in neither. A null model answers `seq: 0` and nothing.
- `admitPut` answers null (admitted) for `'native-mac'` and, for anything else, `{ ok: false, why: 'refused', message: 'This device cannot write to a sheet.' }`. It is called before `service.put`, so before the door. **C6.3's seam:** its `web-cards` branch becomes the check of Y4; `session` and `lines` are passed for that and unused here.
- `registerSheetRemote` registers `sheet.view`, `sheet.lookup` and `sheet.session` (each named session's `deps.placementOf`, those with none left out).

`registerSheet` in `service.ts` changes in three handlers, each reading its `HandlerContext`:

| command | a local caller (`context.remote` absent) | a remote context |
|---|---|---|
| `sheet.put` | every line stamped `by: 'maws'`, as today | no `context.op`: `{ok: false, why: 'refused', message: 'A remote put is a claimed act.'}`. Else `admitPut(op.clientClass, …)`; refused, that answer; admitted, every line stamped `byOf(op.clientClass)` and passed to `service.put` |
| `sheet.read` | as today | `{ model: null, door: { known: false } }` (N13) |
| `sheet.upload` | as today | `{ ok: false, why: 'This device cannot add an image to a sheet.' }` (N13) |

`sheet.body` and `sheet.list` are unchanged in the service.

`spine-root.ts` hands `registerSheetRemote` `placementOf`, read from the index as `sessionOf` is beside it: `index.sessions.getByEngineId`, null while the index is unavailable, `launchedBy` the record's `launchedBy.member` or null. The attention service registers `attention.snapshot` beside `attention.list`: `{ items, silent: silentOf(items) }` over the same list.

### §P4 · The resolver, in `src/endpoint/targets.ts` (M2)

    /** The spine's word on which app session's record names an engine session now; null: none does. */
    export type SheetIndexed = { appSessionId: string; launchedBy?: Spawner } | null;
    /** The index word of each session named, through `sheet.session`, in reads of at most 512; throws when the spine can't answer. */
    export function readSheetIndexed(sessions: readonly string[], dispatch: EndpointServices['dispatch']): Promise<Map<string, SheetIndexed>>;
    /** The resolver's answer: the target a rank is read on, or null (nobody holds a rank). */
    export type SheetPlacement = { target: SessionTarget; launchedBy?: Spawner } | null;
    export function sheetPlacement(session: string, indexed: SheetIndexed, records: Pick<RecordSource, 'record'>): SheetPlacement;
    export function placeSheet(session: string, placing: { dispatch: EndpointServices['dispatch']; records: Pick<RecordSource, 'record'> }): Promise<SheetPlacement>;

`sheetPlacement` is the whole rule, synchronous over what was read:

1. `session` is not an engine session id in the sheet's form (`isSheetSession`): null.
2. `records.record({ lane: 'A', session })` is not null: `{ target: { lane: 'A', session } }`. A terminal session, ranked on its own record, as the `session` rule ranks it.
3. `indexed` is null: null. No record names this engine session now.
4. Else `{ target: { lane: 'B', session, appSessionId: indexed.appSessionId }, launchedBy }`: a MAWS-run session, ranked as the `appSessionId` rule ranks it once placed (`recordOf`: sminos's record of this engine session, the hand-off mark of this app session, the spawner before hand-off).

`placeSheet` is `readSheetIndexed([session])` then `sheetPlacement`; the read is made whatever step 2 will say (N4).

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

`TargetRule` gains `'sheet'`, and `Placing` gains `records?: Pick<RecordSource, 'record'>` (set by `Reads.placing` from the authorizer's source). `resolveTarget('sheet', …)` reads the input's `session`; an input with none, or one that is not a sheet session id, is `no-target`; an act whose `action.session` is present and differs, or that carries a `context` or a `requestDigest`, is `malformed` (the machine's ledger claims no launch, as for the `record` rule); a spine that cannot answer is `unavailable`, logged; a null placement is `unknown`, which authorization answers `grade` as for any session nobody can be told of; else `{ kind: 'session', target, launchedBy }`.

`SessionRanks.holds` (`authorize.ts`) takes a `SheetPlacement` as it takes a `Placement` and a `LaneASession`; a null one holds nothing.

### §P5 · The rows, the calls, the act and its query (M2)

`OFFERS.commands` (`offers.ts`), with `sheet: OfferRow` helpers beside `laneA` and `laneB`:

| name | row | by-effect rule | answered by |
|---|---|---|---|
| `sheet.view` | `{ kind: 'call', executor: 'machine', target: 'sheet' }` | `() => 'view'` | `Calls.#sheet` |
| `sheet.lookup` | the same | `() => 'view'` | `Calls.#sheet` |
| `sheet.body` | the same | `() => 'view'` | `Calls.#sheet`, with N17 |
| `sheet.put` | `{ kind: 'act', executor: 'machine', target: 'sheet' }` | `() => 'converse'` | `machine.op` |
| `sheet.list` | `{ kind: 'call', executor: 'machine', target: 'each-session', grade: 'list' }` | stays `NO_RULE`, unread: the row carries its grade | `Calls.#sheetList` |
| `sheet.read`, `sheet.upload` | none | stay `NO_RULE` | nobody |

What each caller is answered, by the eight steps as they stand:

| request | caller | answer |
|---|---|---|
| view, lookup, body | holds `view` or more on the session | the result |
| view, lookup, body | holds `list` or nothing, or the id places nowhere | `grade` |
| `sheet.put` as an act | holds `converse` or more | `ack accepted`, then `done` with the door's `SheetPutResult` as its result |
| `sheet.put` as an act | holds `view` | `grade` |
| `sheet.put` as a call | anyone | `act-required` (step 1, before any rank) |
| `sheet.put` on a machine whose policy is read-only | holds `converse` or more | `read-only` (a caller below the floor hears `grade` first) |
| any of the five, as the kind its row is | a `web-cards` device | `class` |
| `sheet.read`, `sheet.upload` | anyone | `not-offered` |
| `sheet.list` | any member | the summaries they view, N18's cut |

**`Calls.#sheet`** forwards the call to the machine as `#forward` does and answers through a step taken as the answer goes: where `decision.stands()` is false, the call is decided again, once, through `decision.again` (the rule `execute` already has for a reader's request, `DecisionMoved`), and `unavailable` when it moved again. A caller that lost its standing while the machine was reading is so refused `grade` by the second decision and is sent nothing of the result. For `sheet.body`, a result whose encoding passes the bound `execute` holds every result to is answered as `{ ok: true, output: { kind: 'too-large' } }`.

**`Calls.#sheetList`**: the input held to the schema; the member's `ranks`; `sheet.list` asked of the machine; the summaries with something on them kept (N18); their index words read (`readSheetIndexed`); then, in the step the answer goes, `ranks.current()` or `unavailable`, and each summary kept only where `ranks.holds(sheetPlacement(summary.session, word, records), 'view')`. `door` goes as the machine answered it. `Calls` already holds `records` (`CallsContext.records`).

**The act.** In `Actions.#execute`'s `machine` branch: a row whose target rule is `sheet` sends `claim.target = 'sheet:' + decision.target.session`, and refuses `malformed` with no decided target; every `machine.op` sends `claim.clientClass = channel.clientClass` (N9), and no `pty.op` does: that branch builds the same object for both, and `pty.op`'s claim is a closed shape without the field. `machineOps().op` takes `clientClass` off the claim before the ledger's `begin`, as it takes `target`, and puts it in the `HandlerOp`. The decision is asked whether it stands in the step the act is accepted, as that branch does today.

**The query.** In `Queries.#ledger`: a stored target that starts with `sheet:` is placed through `placeSheet` (the context gains the same `records` the authorizer reads); a spine that cannot answer is `unplaceable` (`unavailable`); a null placement is no binding (`refused`, `grade`); else the binding is `{ member, target, launchedBy, name }` and `Authorizer.#query` decides as for any session: the stored member, still holding `view`. A `web-cards` asker is refused `class` there, `sheet.put` not being among `QUERYABLE_BY_WEB_CARDS`.

**The record source, once.** `endpoint.ts` hands the authorizer, `Calls`, `Queries` and `PlaneFeeds` the one source (`authorization.records ?? this.rl10.members`), so a suite's fake governs every path.

### §P6 · The `sheet` feed, `src/endpoint/sheet-feed.ts` (M3)

`MachineFeed` and `MACHINE_FEEDS` (`apps/org-protocol/src/messages.ts`) gain `'sheet'`; `OFFERS.feeds` gains it; `PlaneFeeds` opens, closes, stops and tells it as it does the attention feed. It names no session and no project. Admission is `Authorizer.#sub`'s, unchanged: any member, never a `web-cards` device.

    subbed { mode: 'snapshot', epoch: 'sheet:<this endpoint's boot>', seq: 0 }
    snap   body { sessions: SheetSummary[] }            // the sheets the member views that have something on them (N18)
    ev     body { session, summary: SheetSummary | null }   // `sheet.changed`'s payload; null: the record went, or the session left the member's view

It is written as `AttentionFeeds` is, and holds to the same four rules, which are that file's and are tested here again: one output is queued at a time; at every change of rights (`accessChanged`) the queued output is checked against the rights now before more of it can leave, held while a rank or an index word is being read, and taken back when it no longer stands; a snapshot of which some pages left cannot be taken back, so the feed ends `behind`; a machine that cannot answer ends it `unavailable`.

| it hears | it does |
|---|---|
| opened | reads the member's ranks and `sheet.list`; changes heard meanwhile are laid over the answer |
| `sheet.changed { session, summary }` (the machine's event) | keeps the summary (drops it for null), marks the session told, drops its index word and reads it again |
| `session.changed { record }` | for each session whose index word names `record.appId`, or that `record.engineSessionId` names: reads its word again |
| `accessChanged` (a record or the head moved) | settles: the ranks read again where they are no longer current |
| room on the subscription | settles |

Settling, in one synchronous step: a session is viewed when its index word is held and `ranks.holds(sheetPlacement(session, word, records), 'view')`. The snapshot goes first, once every listed sheet's word is held. Then, for each session: viewed and told since it was last given, its summary goes (the latest, once, however many announcements came while one waited; a summary equal to the one given still goes, since the local event also announces a queued line and the door's state); not viewed, or gone, while the device holds a summary of it, `{ session, summary: null }` goes. A session the device holds nothing of and does not view is never named.

A `sub` of the feed from a device whose channel did not list `rl2.sheet` is ended `not-offered` as it opens, with nothing read (N20). `PlaneFeeds.open` hands every machine feed it does not name to the attention feed, so the `sheet` branch stands before that line.

### §P7 · The attention feed and the attention list (M3)

Everything in this section is for a device whose channel listed `rl2.sheet` (`RemoteChannel.capabilities`). For any other device the feed and the call do what they do on master, by the code path master has: the feed reads `attention.list`, cuts each app session's list whole by that app session's placements, and sends the array and `{ appSessionId, items }` (N20).

**Each item is cut by its own session.** One function, used by `AttentionFeeds` and by the `attention.list` call's cut (`calls.ts`), says what an item is ranked on: a sheet item (`questionOfItem(item.id)`, `src/shared/attention/sheet-item.ts`) on its engine session through the resolver; any other item on its app session's placements, as today. The feed keeps an index word per engine session its items name (read through `readSheetIndexed`, read again when the app session's `attention.changed` or `session.changed` comes) and gives the device, of an app session's list, the items it views. An output stands while every item in it is viewed. What was given is compared item by item, so a list that the cut leaves the same is not sent again.

So a terminal session's sheet items reach a member who views that session, and its other items stay dropped as today; a MAWS-run session's list is cut as before, its sheet items by the resolver, which places them on the same engine session.

**Silence.** The feed reads `attention.snapshot` in place of `attention.list` and keeps the silent ids, replacing an app session's at each `attention.changed` from that event's `silent`. Its bodies:

    snap   body { items: AttentionItem[], silent: AttentionId[] }      // silent: of the items given, those the machine holds silent
    ev     body { appSessionId, items, silent: AttentionId[] }         // the same, of this session's items given

### §P8 · The capability, and what each peer sees (M3)

`ENDPOINT_CAPABILITIES` gains `'rl2.sheet'`: the endpoint offers `sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.put` and `sheet.list`, serves the `sheet` feed to a device that listed the name, and cuts and words the attention feed for such a device as §P7 says. `RL2_PROTOCOL.minor` rises by one over whatever master holds. `DEVICE_CAPABILITIES` is not changed (N19).

| peer | what it sees |
|---|---|
| the MAWS app of any build, against this endpoint | one more name in `h2`, which it does not read. It asks nothing of the sheet (`dispatchOverLink` refuses every `sheet.*` before the link, by their grades) and lists no `rl2.sheet`, so its attention feed is master's, cut and bytes: a terminal session's sheet items do not reach it until C6.2 lists the name |
| a phone page of any build | every sheet name and the `sheet` feed are `class`; its cards, answers and notifications are untouched |
| a test device that lists `rl2.sheet`, against an endpoint without it | the endpoint's `h2` does not list it: it asks nothing. Were it to ask, a call or an act is `not-offered`, and a `sub` of the `sheet` feed is read as malformed and closes the channel, which is why the feed is asked only behind the capability |
| an app older than this `mawsd` on one Mac (the wire) | calls none of the new commands; `sheet.body` never answers it `too-large`; its puts are stamped `maws` as before |
| the hub | nothing: no listing field, no count, no frame |

### §P9 · What the components draw: Y2, and the stub (M1)

- `SheetBodySchema` (`src/shared/sheet/model.ts`) gains `z.object({ kind: z.literal('too-large') })`. `ReferenceView` (`src/renderer/src/sheet/ReferenceView.tsx`) draws it where it draws `gone`, with `SHEET_WORDS.tooLarge`, **"Too large to show on this device."**; the reference's path and line range, which its head draws, stay.
- `QuestionCard` draws a question marked `tooLarge` as its header and the same sentence, with no option, text field, attachment, Dismiss or queued state. `sendOf` never meets a draft for it, since nothing can make one.

Both are states of shared components that no local surface can reach: the local windows and the local page read the model and whole bodies.

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves. "Both kinds" means the clause's tests run for a terminal session and for a MAWS-run session.

| clause | what it says | proven in |
|---|---|---|
| A1 | a caller holding `view` reads the view, its lookups and a body and is refused a put; one holding `converse` puts lines; one holding `list` or nothing is refused each (both kinds) | M2 |
| A2 | `sheet.list` shows a caller no session it does not view | M2 |
| A3 | the `sheet` feed shows a caller no session it does not view, and tells a change to a subscriber that views the session and to no other | M3 |
| A4 | the resolver: an id an app session named before a `/clear` is not that app session's any more (§P4's two rows); the spawner is admitted before hand-off and not after | M2 |
| A5 | a caller that loses its standing while a body is on its way is not sent it | M2 |
| A6 | a caller that loses its standing while a feed message is on its way is not sent it | M3 |
| A7 | an act replayed under its operation id is answered from the ledger; the same lines under a new operation id are applied once; a query of a sheet act after the caller lost the session is refused | M2 (the ledger and the query; once, against the stand-in door's staged outcome), M4 (once, against the real step) |
| A8 | a line arrives stamped by the requester's class whatever it claimed | M1 (the handler and `byOf`), M2 (over the channel) |
| A9 | a view of a record whose closed history alone exceeds the bound still lists a small open question, which is then answered; so does one whose pending outcomes alone exceed a page, and one with an oversized item ahead of the small question, which arrives as a stub | M1 (the cut, on built records), M2 (read and answered over the channel) |
| A10 | a surface handed one page of two keeps its drafts | M1 |
| A11 | a body over the bound answers as too large, and the reference viewer draws it | M2 (the answer), M1 (the drawing) |
| A12 | a terminal session's sheet attention item reaches a remote subscriber (one that listed `rl2.sheet`, N20) | M3 (its first test fails on master) |
| A13 | a device that subscribes after the first scan learns which items are silent | M3 |
| A14 | the phone's class is offered none of it | M2 (the names), M3 (the feed) |
| A15 | a device or an endpoint that did not list `rl2.sheet` is sent nothing new, with today's question and permission paths unchanged for it | M3 |
| A16 | live, on one Mac: a scratch native device against a real record and the real door, a view read, a body fetched, a Send applied, their sizes and times recorded | M4 |

## Plan of Work

Four milestones. M1 changes nothing a remote caller can reach. M2 opens the rows. M3 opens the feeds and lists the capability. M4 is the live run and the acceptance.

### M1 — The shapes, the wire and the service's remote side

**At its end.** The spine answers a page of a session's view and a lookup; a put that arrives under a claim is stamped from the claim's class and refused for any class but a native device's; the spine says which app session names an engine session, and what of its attention list is silent. The components draw a body too large to send and a question too large to send. No offer row exists for any of it, so no remote caller reaches it.

**Touches.** New: `src/shared/sheet/view.ts`, `src/services/sheet/remote.ts`, and their tests. Changed: `src/shared/sheet/model.ts` (the body's variant); `src/shared/ipc/schema/sheet.ts`, `names/sheet.ts`, `grades/sheet.ts`; `src/shared/ipc/schema/attention.ts` with its names and grades; `src/shared/ipc/schema/host.ts`, `machine.ts`; `src/shared/ipc/client.ts`; `src/shared/ipc/names.ts` (the main-only set); `src/shared/ipc/wire.ts` and the three pinned files; `src/services/machine-ops.ts`; `src/services/sheet/service.ts` (`registerSheet`); `src/services/attention/service.ts`; `src/services/spine-root.ts`; `src/endpoint/by-effect.ts` (a `NO_RULE` row for each of `sheet.view` and `sheet.lookup`, which `test/endpoint/by-effect.test.ts` requires of a by-effect name); `src/renderer/src/sheet/ReferenceView.tsx`, `QuestionCard.tsx`, `copy.ts`.

**Interfaces.** Exposes §P1, §P2, §P3 and §P9. Consumes C3's service, reader and components.

**Decisions.**

- Records for the size cases are built in a temporary directory with `test/support/sheet-records.ts`, never added to the pin: a `state.json` whose `closed` map encodes past 4 MiB beside one open question; one whose `pending` holds forty outcomes of 20,000 characters each beside one open question; one whose first open question holds 600 KiB of text (an imported question, which has no bound) ahead of a small second one.
- The digest is over the items of every page in order, so two cuts of one model are one cut whatever the page a caller asked for.
- `registerSheet`'s handlers take the context as their second argument (`ServiceHandler`, `src/shared/spine/bus.ts`); the page server's calls reach the service in process and never these handlers, so the page's own `by: 'page'` is untouched.
- The copy is one sentence used twice. It is the composite's; no other string is added.

**Does not touch.** `src/endpoint/` beyond the two `NO_RULE` rows; `apps/`; `src/main/`; the renderer's stores and tools; `src/services/sheet/owed.ts` and anything of C5's.

**Proves.** A8 at the handler, A9 at the cut, A10, A11's drawing. Its tests also pin:

- `viewItems`: the order of the four collections; nothing of `closed`; no `sent` entry with a verdict; a queued retraction present.
- `cutPages`: no item split; every page's encoding at most `SHEET_VIEW_PAGE_BYTES`; the three built records (the closed history: one page holding the open question; the pending outcomes: more than one page, the open question in the last; the oversized question: a stub in its place and the small question after it, the stub under 4 KiB).
- `takePage`: page 0 of two answers `whole: null`; both answer the whole; a page of another cut arriving between them answers null and starts again only at a page 0; and, with `reconcile` (`src/renderer/src/sheet/memory.ts`), a memory holding a draft on a question of page 1 keeps it when only page 0 was taken, because no model was made.
- `modelOfView`: equal to the model less `closed` and the verdicts for a view with no lookup; with a lookup's `sent` and `closed`, `reconcile` retires an act the lookup says was accepted.
- `viewPage`: two calls with no change between them answer one `cut`; a queued line appended between them answers another `cut` with the same `seq`; a page past the end answers no items; a session with no record answers `exists: false`.
- `lookup`: named keys and ids only; more than 200 of either is the schema's refusal; an answer that would pass the page's size returns the rest in `left`.
- The put's handler: a local context stamps `maws`; a remote context with a native claim stamps `maws` over a line that said `desk` or `page`; `byOf('web-cards')` is `desk`; a remote context with a `web-cards` claim, and one with no claim, are refused and the stand-in door is not run (its inbox is unchanged).
- `sheet.read` and `sheet.upload` under a remote context answer nothing of the record.
- `machine.op`: a claim with `clientClass` reaches the handler's `op`; the ledger's entry holds no `clientClass`; a claim's `sheet:<id>` target is what `machine.opQuery` answers; a `sheet:` target that is not a session id is the schema's refusal.
- `attention.snapshot`: the list's items, and as silent the ones `setSheetItems` was told were.
- `ReferenceView` with a `too-large` body, and `QuestionCard` with a `tooLarge` question, each drawn with the sentence and, for the card, with no control (`fixtures.test.tsx`'s way).

**Nothing in use changes, shown by:** every existing suite of `src/services/sheet/`, `src/shared/sheet/` and `src/renderer/src/sheet/` passing unedited; `test/endpoint/grades.test.ts`'s section "the sheet, refused to every remote caller until C6" passing unedited and extended by the two new names (`not-offered` under the real table, `no-rule` under its fixture table); `e2e:sheet-page` and `e2e:transcript` green (the local page and the app's side sheet over the two changed components).

**Gate.** Class 1a, `e2e:sheet-page`, `e2e:transcript`.

### M2 — The resolver, the rows, the act and its query

**At its end.** A test device on a sealed channel reads a session's view, its lookups and a body, lists the sheets it views, and appends lines under an act, for a terminal session and for a MAWS-run session, each held to its rank through the resolver. A put is in the machine's ledger under its session, and its query is ranked again.

**Touches.** `src/endpoint/targets.ts`, `offers.ts`, `by-effect.ts`, `authorize.ts` (`Reads.placing`, `SessionRanks.holds`'s type; no step is edited), `calls.ts`, `actions.ts`, `queries.ts`, `endpoint.ts` (the record source handed on); `src/services/machine-ops.ts` only if M1's review left something. New: `test/endpoint/sheet-target.test.ts` (the rule, on fakes), `test/endpoint/sheet-rows.test.ts` (over the channel). Edited: `test/endpoint/grades.test.ts` (C3's section is replaced by a line pointing at the new suite, with its two still-true cases kept: `sheet.read` and `sheet.upload` are `not-offered`), `test/endpoint/by-effect.test.ts` (three rows are rules now), `test/endpoint/fake-services.ts` if it needs a spine that answers `sheet.*`.

**Interfaces.** Exposes §P4 and §P5. Consumes M1's `sheet.session`, the handlers of §P3, `claim.clientClass`, the `sheet:` target and the body's variant.

**Decisions.**

- `sheet-rows.test.ts` runs the real sheet service over a temporary sminos home and the stand-in door behind the fake services' `machine` dispatch, with `machineOps` over a real ledger, so a put crosses every layer this child writes. Its record source is a fake, as in `grades.test.ts`; its index is a table the test owns (engine id to app session and spawner), answered as `sheet.session`.
- The two kinds are one parameterised block: the same assertions over a lane A record and over a lane B record with an index word.
- The standing lost on the way (A5) is shown with the machine's answer to `sheet.body` held behind a gate the test opens after it removes the caller's share: the device receives `grade` and never a `result` carrying the body.
- "Applied once" under a new operation id is shown with the stand-in door's staged outcome (`<session>.next/`, C3's §E): the second act's result names the key's standing verdict and the record holds one answer. The real step's behaviour is M4's.
- The door's budget is a fact to pin, not to assume: a put the stand-in door's barrier holds for 12 seconds still answers `done`. Should the endpoint's dispatch prove bounded at the default 10 seconds, the bound is lifted for `machine.op` carrying `sheet.put` to `SHEET_PUT_BUDGET_MS`, in `src/mawsd/front.ts`, and that is written here.

**Does not touch.** `WEB_CARDS`, `QUERYABLE_BY_WEB_CARDS`, `#asPending`, `stepUpRequired`; `attention-feed.ts`, `plane-feeds.ts`, `subscriptions.ts`; `apps/org-protocol`; the capability lists; `src/main/`.

**Proves.** A1, A2, A4, A5, A7 (ledger, query, once against the stand-in), A8 over the channel, A9 over the channel, A11's answer, A14 for the names. Its tests also pin:

- §P4's table, row by row, at `sheetPlacement` and again over the channel for the rows a device can tell apart.
- The spawner: admitted to the view and to a put while the app session is not handed off; `grade` once it is and no record is held; by the record once one is.
- A `sheet.put` sealed with a `context`, or with an `action.session` that is not its args' `session`, is `malformed`.
- A caller holding nothing is answered `grade` for an id that exists and for one that does not, and the machine is asked `sheet.session` once in each case and nothing else (the fake services' record of requests).
- No sheet request reads the engine host (`session.status` is never asked).
- The act: `ack accepted`, `done` with `{ ok: true, results }`; the inbox's line says `by: 'maws'` where the device's said `desk`; `machine.opQuery` answers the target `sheet:<id>`.
- The replay: the operation sealed again under its operation id (a new nonce, the same args: what a device sends after a lost acknowledgement) answers `done` with the first result, the door is not run and the inbox holds the lines once; the same sealed bytes sent twice are refused `replayed` by freshness before anything is read; the same operation id with other lines is the ledger's `op-conflict`; and a query of the operation answers `done` with that result.
- The query: answered to the sender while they view the session; `grade` after their share is removed; `grade` for another member; `unavailable` while the spine cannot answer `sheet.session`.
- The phone's device: `class` for each of the five names sent as the kind its row is, and for a query of a sheet act; `not-offered` for `sheet.read` and `sheet.upload`, as for anyone.
- `sheet.list`: a member who views two of four sheets gets those two; a drained sheet is left out; the result's `door` is the machine's.
- The body: a reference of 3.5 MiB of image bytes answers `{ kind: 'too-large' }`; one of 100 KiB answers its bytes.
- A view of each of M1's three built records is read whole through `takePage`, and its small question answered by an act.

**Nothing in use changes, shown by:** every other suite of `test/endpoint/` passing unedited (the two edited files are named above, each edit the removal of a refusal this milestone ends); `e2e:remote`, `e2e:lane-a` and `e2e:desk-web` green.

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`.

### M3 — The `sheet` feed, the attention feed's placement and silence, the capability

**At its end.** A device that subscribes to the machine's `sheet` feed is told the sheets it views and each change of them, and nothing of any other. A terminal session's "Question waiting" item reaches another machine's subscriber. A device that listed `rl2.sheet` learns, at any subscription, which waiting items are silent. The endpoint lists `rl2.sheet`.

**Touches.** New: `src/endpoint/sheet-feed.ts`, `test/endpoint/sheet-feed.test.ts`. Changed: `apps/org-protocol/src/messages.ts` and `channel.ts` (the feed's name, the minor) with their tests; `src/endpoint/offers.ts` (`feeds`), `plane-feeds.ts`, `attention-feed.ts`, `calls.ts` (the `attention.list` cut), `capabilities.ts`, `endpoint.ts`; `test/endpoint/attention-feed.test.ts` and `feeds.test.ts` (added cases; no existing case edited: the first file's channel stand-in gains the `capabilities` field a real channel has, an empty list); the pins that hold the capability list or the minor (`apps/org-protocol/test/messages.test.ts`, and what `test/cross-build/` compares), each moved by the name alone.

**Interfaces.** Exposes §P6, §P7, §P8. Consumes §P4's `readSheetIndexed` and `sheetPlacement`, M1's `attention.snapshot`, and the record source `endpoint.ts` hands on.

**Decisions.**

- The first test written is A12's, against master's behaviour: a lane A record, an index word and one sheet item under the terminal session's app session; a subscriber that listed `rl2.sheet` and views the session receives the item. It fails before the change (master cuts the item whatever the device listed) and passes after.
- The attention feed keeps master's path for a device that did not list the name as code that is not edited, not as a second implementation written to match: the new cut and the new read are a branch taken at `open`, and the existing cases, which run such a device, are the proof it is the same.
- The sheet feed's suite is on a channel stand-in with the machine and the ranks in the test's hands, as `attention-feed.test.ts` is, for the transitions; `feeds.test.ts` gains one end-to-end case over a real channel for each feed.
- Whether the sheet feed and the attention feed share a base is the executor's call on the diff: the four rules of §P6 must hold in both and be tested in both. A shared base that edits `AttentionFeeds`'s existing tests is the wrong side of that call.

**Does not touch.** `src/main/` (`DEVICE_CAPABILITIES`, `remote-attention.ts`, `dispatch.ts`); `apps/desk-web`, `apps/desk-hub`; `notify.ts`; the `cards` view; the rows of M2.

**Proves.** A3, A6, A12, A13, A14 for the feed, A15. Its tests also pin:

- The snapshot holds only viewed sheets with something on them; a session shared a moment later arrives as a change; one unshared goes as `{ session, summary: null }`; a member who views nothing holds an open, empty feed.
- A6: a change queued and not yet taken (no credit) while the member's share is removed is taken back, and the device, given credit, receives `summary: null` for a session it held and nothing for one it did not.
- A snapshot of which a page left when the rights moved ends the feed `behind`; a machine that cannot answer `sheet.list` or `sheet.session` ends it `unavailable`.
- Two announcements with one summary are two changes heard and one told; an announcement that only the door's state caused is told.
- The attention feed, for a device that listed the name: a terminal session's sheet item reaches a viewer and its other items do not; a MAWS-run session's list is unchanged by the cut; an item of a session unshared while queued is not sent. For a device that did not: the terminal session's sheet item is not sent, and the machine is asked `attention.list` and never `attention.snapshot` or `sheet.session`.
- Silence: a device that listed `rl2.sheet` and subscribes after the items were first told gets `{ items, silent }` with the silent ids, and a later change carries its own; a device that did not list it gets the array and `{ appSessionId, items }`, compared whole with what master sends for the same scene.
- The `attention.list` call, from a device that listed the name, keeps a terminal session's sheet item for a viewer and drops it for anyone else; from one that did not, it answers as master does.
- A `sub` of the `sheet` feed from a native device that did not list `rl2.sheet` ends `not-offered`, and the machine is asked nothing for it.
- A `web-cards` device's `sub` of the `sheet` feed is `class`.
- `dispatchOverLink` (`src/main/machines/remote/dispatch.ts`) sends none of the eight `sheet.*` names over a link, whatever the peer listed; `DEVICE_CAPABILITIES` does not hold `rl2.sheet`.

**Nothing in use changes, shown by:** every existing case of `attention-feed.test.ts` and `feeds.test.ts` passing unedited, which run devices that do not list `rl2.sheet`, and a case added to each that holds such a device's messages equal, whole, to what the same scene gives with the sheet's records absent; `e2e:remote` green (the app against this endpoint: its Needs you, its notifications and its answers over a machine link); `e2e:desk-web` green (the phone's page built over the changed org-protocol).

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`.

### M4 — Live on a Mac, the acceptance as written, the record

**At its end.** On one Mac, a scratch native device has read a real terminal session's sheet through a scratch endpoint, fetched a reference's body, and sent an answer that the session's agent received, once; the sizes and times are written here. Every clause of the table above has its evidence named.

**Touches.** New: the rig, `test/live/sheet-remote.live.test.ts`, in the `live` project of `vitest.config.ts` (which exists only under `MAWS_LIVE=1`, so no gate runs it; if that project's setup assumes what this rig lacks, the rig takes a config of its own beside it, as C4's `apps/sheet-page/live.config.ts` does). This document's Progress, its "As run" table under Concrete Steps, and its retrospective. `docs/tech-debt-tracker.md` for a limit accepted.

**Interfaces.** Consumes everything of M1 to M3, as landed.

**Decisions.**

- The rig is assembled from what exists and adds no harness of its own kind: C4's scratch and terminal (`writeScratch`, `Daemon`, `Terminals`, `recordState`, `inboxLines` in `apps/sheet-page/e2e/live.ts`: one scratch root holding a home, a sminos home, a project and a profile, the terminal a real `claude` under the doperpowers checkout's plugin with the sheet's setting on); the org and the machine's place in it from `e2e/support/local-org.ts` and `profile-daemon.ts` (a private `mawsd`, its endpoint's direct listener on loopback behind the fake tailnet table, enrolled with its own code); sminos's record of the session from `e2e/support/fake-sminos.ts` on the scratch RL10 socket, which states the real session's id as a lane A member owned by the device's member (no sminos daemon runs in the scratch, so nothing else speaks on that socket); the device a `TestDevice` that lists `rl2.sheet`, listed by the org's admin, dialled with `test/endpoint/carriers.ts`' `dialDirect`.
- `MAWS_SMINOS_CLI` names the checkout's `sminos`, so the door is the real one.
- Times are read on the device's clock around each request, three runs of each read, the median written; sizes are the encoded `result` or `done` message.
- A MAWS-run session is not part of the live run: its delivery is the parent's C5's, and the composite lets C6.2 and C6.3 check it live. The suites of M2 and M3 cover that kind against the stand-in door.

**Does not touch.** The owner's profile, home, sminos home or org; any machine but the one it runs on.

**Proves.** A16, and A7's "applied once" against the real step. The steps and what each must show are Concrete Steps.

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

**M4.** On a Mac, under the load rule, with the tree built from the landing's head (`pnpm install && pnpm build`) and `<doperpowers>` a checkout whose sminos has the sheet (the set's pin in `test/fixtures/sheet/PROVENANCE.md` names the revision).

    SHEET_LIVE_DOPERPOWERS=<doperpowers> SHEET_LIVE_OUT=/tmp/<a new directory> \
    [SHEET_LIVE_CLAUDE=<the terminal's claude>] [SHEET_LIVE_MODEL=haiku] [SHEET_LIVE_BUDGET=1.00] \
    ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
      MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-remote.live.test.ts

1. The scratch `mawsd` starts, enrolls and is listed; the device's channel opens and the endpoint's `h2` lists `rl2.sheet`.
2. The terminal session is asked to put three questions on its sheet in one call, one of them referencing the project's README. The record exists and holds three open questions.
3. The fake sminos states the session as a lane A member owned by the device's member. The device subscribes to the `sheet` feed: the snapshot holds one summary, `open: 3`.
4. `sheet.view { session }`: one page, `pages: 1`, three `open` items in the record's order, `door` available. Its size and time are noted.
5. `sheet.body { session, of: { ref } }` for the README's reference: `kind: 'text'`, the text the file held when it was asked. Its size and time are noted.
6. One act, `sheet.put`, answering the first question, its line saying `by: 'page'`: `ack accepted`, then `done` whose result's entry for the key reads `applied`. The inbox's line reads `by: 'maws'`. The feed tells `open: 2`. The agent's next message quotes the answer. `sheet.lookup { keys: [the key], ids: [the question] }` answers the key `accepted` or `delivered` and the question closed `answered`. The times to `ack` and to `done` are noted.
7. The same lines under a new operation id: `done`, the entry for the key carrying its standing verdict; the record's `closed` entry for the question is unchanged and the agent is told nothing more.
8. A second member's device, holding nothing on the session: `sheet.view` is `grade`, and its `sheet` feed's snapshot is empty.
9. The terminal is closed. `sheet.put` answering the second question: `done`, its entry `queued`; `sheet.view` shows it queued on the question.
10. Everything is stopped; no process names the scratch.

**As run** (filled by M4):

| step | size (bytes) | time (ms, median of three) | on which head |
|---|---|---|---|
| 4 · the view | | | |
| 5 · the body | | | |
| 6 · the put, to `ack` | | | |
| 6 · the put, to `done` | | | |

## Outcomes & Retrospective

Pending — written at finish.

## For the composite's writer

State, like Progress: each sentence of the composite this child's work makes false or incomplete, with the replacement proposed. None contradicts a sentence marked binding; entries 1 and 2 complete the resolver's paragraph, which is binding, and stand as proposals until ruled.

1. **§2, "a session id that resolves to no record, or to more than one, is refused."** Incomplete: the index binds an engine session id to at most one record (`bindRow`, `src/services/index/sessions.ts`), so "more than one" has no case, and the kind is not the index's to say. *Proposed:* "A session id is a terminal session's where sminos holds a terminal session's record of it. Otherwise the index says which app session's record names it now, and one that no record names is refused."
2. **C6.1's Acceptance, "an engine session id an app session named before a `/clear` is refused."** Incomplete: at a `/clear` the index keeps the old transcript as a record of its own, with a fresh app session id. *Proposed:* "an engine session id an app session named before a `/clear` is never ranked through that app session: it is refused while no record names it, and once the index holds the old transcript as its own record a caller is ranked on sminos's record of that engine session alone."
3. **§4, "each page names the model's sequence number it was cut from. A surface treats the pages as a sheet only when it holds all of one sequence number".** False as an identity: a queued line, a retraction and a reference's `changed` move the view without moving `seq`. *Proposed:* "each page names the cut it belongs to, a digest of the whole view, and how many pages that cut has. A surface treats the pages as a sheet only when it holds every page of one cut".
4. **§3, "A capability, `rl2.sheet`, is listed by an endpoint that offers these and by a device that reads them."** Incomplete for the cut: a device that lists it is sent the attention feed's snapshot as `{ items, silent }` and no longer as an array. *Proposed addition to C6.2's Design inheritance:* "C6.2 adds `rl2.sheet` to the app's capabilities together with its reader of the attention feed's snapshot and changes in the shapes C6.1 fixed; until it lands the app lists none of it."
5. **§3's table, `sheet.list`, "cut per session to those the caller may view", and "A machine feed named `sheet` carries what `sheet.changed` carries locally".** Incomplete: a record outlives its questions, so the whole list grows with a machine's age. *Proposed addition:* "A remote list and the feed's snapshot hold only sheets with something on them; a sheet that drains is still told as a change."
6. **§2, "a later query of it is authorized against the session as it stands then".** Incomplete for C6.3, which reads a Send's fate by the act's query: after a `/clear` the old engine session id may place nowhere, and the query is refused. *Proposed addition:* "A query of an act on an engine session that no record names any more is refused; the phone then shows the Send as not confirmed."
7. **§4, "its card says it is too large to show on this device", and Y2.** Y2 names the body's drawn state alone; the stub's card is shared by both surfaces too and is built here, in `QuestionCard`. *Proposed:* Y2 reads "The too-large body and the too-large question: the body result's too-large answer and the reference viewer's drawn state for it, and a stub's drawn card, in `src/shared/sheet/` and `src/renderer/src/sheet/`."
8. **Y1's list.** To add, as fixed here: the names `sheet.view` and `sheet.lookup`; the attention feed's bodies for a device that listed `rl2.sheet`; the internal reads `sheet.session` and `attention.snapshot`.
9. **§3, "The `attention` feed places a sheet item by the resolver, so a terminal session's items reach another machine's app".** Incomplete: it would show today's app a "Question waiting" row for a terminal session before C6.2 has taught it what the row opens. *Proposed:* "For a device that listed `rl2.sheet`, the `attention` feed and the `attention.list` call place a sheet item by the resolver, so a terminal session's items reach another machine's app from C6.2 on; a device that did not list it is sent the feed as today." The binding "each attention item" holds: today's cut places a MAWS-run session's sheet item on the target the resolver gives it (N20).
10. **Risks, "Two builds beside each other in the sheet service."** To add: the shared files are `service.ts` (`registerSheet`), `spine-root.ts`, `src/shared/sheet/model.ts`, `wire.ts` and the three pinned wire files; this child's own code is in `src/services/sheet/remote.ts` and `src/shared/sheet/view.ts`.

**What C6.3 finds here** (no sentence changes; where its seams are): the class's names in `WEB_CARDS` and `QUERYABLE_BY_WEB_CARDS` and its rule in `#asPending` (`src/endpoint/authorize.ts`), none edited; `admitPut`'s `web-cards` branch (`src/services/sheet/remote.ts`), which is called before the door with the class, the session and the lines; `byOf`, which already answers `desk`; `viewItems` and `cutPages` as two functions, for the phone's part; `HandlerOp.clientClass`, set for every machine act.
