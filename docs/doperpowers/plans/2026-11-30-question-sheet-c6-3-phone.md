# Question sheet, C6.3 — the phone: execution (2026-11-30)

> **Composite:** `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child **C6.3** (The phone). **Parent pin:** `758fe96ac` (the composite's last change on MAWS master, read at master `5e0f62e09`; SHA-256 of its body as read: `c6eec276a0559415631e906e753bf655d468e0fdf814114976e82d3d7ceb19c8`). Re-pinned 2026-11-29 from `7c5cbcb3b`: that change took this document's list for the composite's writer into §6, Y1, Y3 and the parent's X5, and nothing in it disagrees with this document. **Ticket:** MAWS board #901, under #871. The child's section in the composite ("### C6.3: The phone") is its spec. The composite's section 6 is its design, binding throughout, with the owner's two rulings in it (the push once per ask; a lone Dismiss or Take back is its own act and its own gesture, at once); sections 1, 2 and 4 bind it through what C6.1 built. It consumes the contracts Y1 and Y2 as C6.1 fixed them and owns Y3 (the sheet count and the push) and Y4 (the phone's binding), whose shapes are fixed here. The composite's parent, `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, is read for its §4, §8, §8.4 and its contract X5. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Written against:** this branch's code at `acdac8280` (C6.1's landing head; C6.1's milestones M1 to M3 are in it). Every fact below about what exists was read there and names its file and symbol. Master has since taken C6.1 whole (`ae747ca8f`, and its live rig at `95f3cbf42`); master was merged into this branch at `5e0f62e09` before M1, which brings `test/live/sheet-remote.live.test.ts` and changes none of the facts below.
>
> **Read before M1:** the composite whole; C6.1's execution document, `docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md`, for its Words, its decisions N1 to N24, its §P1 to §P9 and every "As built" (they are the shapes this child consumes, and this document uses its words without defining them again); the opening comments of `src/endpoint/authorize.ts`, `notify.ts`, `plane-a.ts`, `plane-b.ts`, `subscriptions.ts`, `sheet-standing.ts`, `sheet-handover.ts` and `rl10/members.ts`; `apps/desk-web/CLAUDE.md`.

After this child, a person who owns a session sees on the phone's cards that it has questions on its sheet, opens the session there, and answers, dismisses and takes back, each under one passkey gesture, for a terminal session and for a MAWS-run session, running or stopped. The phone is told when a session's sheet gains a question, once per ask, also when the Mac is quiet and nothing is open on it. The phone's page is code the hub serves and the endpoint does not trust, so everything it may read or write of a sheet is cut to a session its member owns, to what is on the sheet to be acted on, and to lines that match what the sheet holds at that moment.

Nothing in use changes: with no session on the sheet, today's question and permission cards draw, answer and notify as before, for today's page and for the new one.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause". The owner looks at the built screens on a real phone before the landing is merged (M6).

## Progress

- [x] (2026-11-30) This document written against this branch at `acdac8280`.
- [x] (2026-11-30) The document's buildability review: fifteen findings, fourteen taken by rule and one (a hub that sends no presence for an unchanged number) weighed and declined in V16a, with the composite's sentence put to its writer.
- [x] (2026-11-30) One narrow re-check of that repair: eleven findings, ten taken by rule and one (a qualification of V16a's reasoning) taken into its wording. It is the document's last review: the milestones' task reviews and the branch review check it from here.
- [x] (2026-11-29) Master merged at `5e0f62e09`; the document re-pinned to the composite at `758fe96ac`, whose change took the first list for its writer; the live cap set to the dispatcher's US$0.50 for the whole child.
- [x] (2026-11-29) M1 — The binding, the phone's part and the machine side. `7127f6e77`, review fix `d7d39c61e`; task review clean after one round (an image on a retraction; a whole-machine `list()` behind one session's page). Class 1a green but the hosted runner's 5 s timeout in a suite M1 does not reach.
- [x] (2026-11-30) M2 — The endpoint opens the sheet to the phone's class. `427ae23e9`..`b559d3324`, fixes `00c3189bb`..`805350995`; task review clean after three rounds (withheld query path, one read sequence for every refusal, a named binding fault without a second dispatch, the stopped probe against a launch, the page budget, the part's hold, missing acceptance cases). Gates green on `805350995`: class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`, `e2e:desk-web-hub`, `e2e:cross-build`.
- [x] (2026-11-30) M3 — The count and the push, on a quiet machine and across a restart. `0fad5117c`..`2a75f87cc`, fixes `e85080834`..`dc9f899d2`; task review closed after two fix rounds and a narrow confirmation, whose one remaining finding (a mixed listing's unconfirmed zero across a stop: a badge one too many, never a lost push) is in the tracker. Gates green on `dc9f899d2`: class 1a, `e2e:remote`, `e2e:lane-a`; `e2e:daemon-idle-enrolled` green on `c70527185` (the watch unchanged since).
- [ ] M4 — The walk: every publication path the class can reach, against the floor.
- [ ] M5 — The sheet on the phone's cards screen.
- [ ] The branch review (high rung).
- [ ] M6 — The built screens, for the owner's look. The landing's merge waits on the owner's yes.
- [ ] M7 — Live on a Mac, the acceptance as written, the record (done: nothing; its MAWS-run step waits on the parent's C5).
- [ ] The landing (M1 to M7's rig, one pull request).

## Words this document adds

C6.1's document defines lane A and lane B, sminos's record, the index's record, the resolver, the binding, a placement, a publication, its hand-over, the standing check, admission, the view, a cut, a stub, the claim, a test device. Added here:

- **The class** is the phone's device class, `web-cards` (`DeviceClass`, `apps/org-protocol`): a device whose key lives in a browser, whose code the hub serves, and whose every act carries a WebAuthn assertion (`src/endpoint/step-up.ts`). **The page** in this document is desk-web's cards part (`apps/desk-web/src/cards/`, `src/views/cards/`), not the local sheet page.
- **The class's floor** is ownership: the member is named among the session's owners, or is one of the machine's owners where the record names `@machine` (`owns`, `src/endpoint/grades.ts`). It is not a rank: a share at `manage` is not ownership.
- **A listing** is the machine's signed record of a session at the hub (`src/endpoint/listings.ts`). **A listing id** is the id it is under: a terminal session's engine session id, a MAWS-run session's app session id. **The join** is how `Members` (`src/endpoint/rl10/members.ts`) knows which app session a MAWS-run session's sminos member belongs to; a MAWS-run session is listed only once joined.
- **The count** is the one number per listing id the hub holds for a session (`relay_pending`, `apps/desk-hub/src/objects/relay.ts`), which every member's page is sent and the page cuts to its member's own sessions (`boardOf`, `apps/desk-web/src/cards/board.ts`). **A contribution** is one source's part of it: the session's requests (sminos's for a terminal session, the engine host's broker items for a MAWS-run one) or its sheet.
- **Waiting**, of a sheet question: listed in the model's `open` with no queued answer on it (what the summary's `open` counts). **Live**, of a question: not closed, so in the model's `open` or its `hidden`, whatever is queued on it. **Counted**, of a question: the notifier has made its push decision for it (pushed, or waived at a baseline); it stays counted for as long as it is live, so the same ask never pushes twice.
- **A stamp** is the size and modification time of a record's `state.json` and `inbox.jsonl`, as the sheet service compares them (`stampOf`, `src/services/sheet/service.ts`). It says a record changed and nothing of what it holds.
- **The part** is the sheet part of a `cards` subscription: the phone's cut of the view, sent by the endpoint on that subscription.
- **The bound** is what a phone's put says beside its lines: for each answer and each dismissal, the question's id, its revision and its digest.

Interface sections are §Q1 to §Q7. Decisions are V1 to V24, with V15a, V16a and V23a. Acceptance clauses are B1 to B19.

## Verification

- This document: the buildability review (the composite's Verification), once, and one narrow re-check of its repair.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed before M2, M2 before M3, M3 before M4: each consumes the one before. M5 consumes M1 and M2.
- The branch: doperpowers:review-code at **high** (the composite's Verification: it widens the passkey-held class). The review's lens is M4's sentence: whether any path lets the class observe or affect a sheet of a session its member does not own, and whether the count and the push hold across a quiet machine and a restart. One landing.
- A fix made after the branch review that touches `src/endpoint/`, `src/services/sheet/` or `src/mawsd/sheet-watch.ts` is reviewed at high.

## Constraints on every milestone

**Binding inheritance.**

- The engine is unmodified (charter D-1). Nothing here touches it.
- The composite's §1 and the parent's X5 and X2: no second reader of a record and no second path to the door. Every read here is the model `SheetService.read` verified (or the one it last verified, `verified`); every write is `SheetService.put`. The watch outside the spine reads no record (V17).
- The composite's §2: every remote path places a session through the resolver, evaluated again at every admission and every hand-over (C6.1's N5 and §P4, used as built). This child changes no grade and not the resolver (Y1); it adds ownership to what the standing step can judge (§Q3).
- The composite's §2, below the floor, as this child must hold it for the class: **nothing a `web-cards` caller can observe depends on a sheet of a session its member does not own**: not an answer, a refusal's reason, a refusal's time, a failure (a failure's message is a publication like any other), a message's presence or order on a subscription, or a push. What every member of the org is sent of a listed session stays what it is today: one presence frame for each `notify` the endpoint sends, holding that session's number and the frame's kind (V16 says what that lets a member who does not own it learn, and why the hub is not changed). M4 proves it over every path, and V1 is the rule that makes it provable.
- The composite's §6, binding throughout: the class reads the part and one body, writes one act bound to the record, names neither the view nor its lookups nor `sheet.list` nor `sheet.upload` nor a feed; `by` is the endpoint's to say; one Send is one act and one gesture, a lone Dismiss or Take back its own act and gesture at once; the push is once per ask and follows question ids; a quiet machine still counts and pushes; the hub learns no question text and no body.
- The composite's §6, Versions: what changes for the phone changes only where the page and the endpoint both listed `rl2.sheet-cards` (V10). A page or an endpoint that did not is sent, and sends, today's messages and nothing else.
- Y2 is consumed as built: `RemoteSheetBodySchema`, `takePage`, `modelOfView`, `SheetTooLarge`, the cards' too-large states. The components (`src/renderer/src/sheet/`) are not edited by this child; a need to edit one is a finding for the composite's writer (last section) before it is an edit.
- Nothing in use changes. Each milestone's "Proves" says which existing suites show it and which existing tests or doubles it had to edit and why.

**The repository's rules** (`CLAUDE.md`).

- Gates run on GitHub Actions: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` is class 1a; an e2e group is `--gates e2e:<group>`; a call naming no gates is refused. `e2e:desk-web` and `e2e:sheet-page` are pool groups, and `e2e:desk-web-hub` runs only when named. While the Linux runner pool is down, add `--class1a linux` to run class 1a and the pool groups on hosted runners. Electron e2e groups (`e2e:remote`, `e2e:lane-a`) and every measured bound run on a Mac lane through the same script.
- **Nothing is installed, built or run as Electron on the machine the executor works on.** From M3 on no test runs there at all (the dispatcher's ruling of 2026-11-29, after an M2 run through `pnpm` installed the tree's dependencies there): every test, RED included, runs through the gate on a commit, a throwaway one for RED; nothing is ever invoked through `pnpm` there. A pinned file that only a generator can write (`wire-manifest.json`) is taken from the generator's output printed by a throwaway commit on Actions, as C6.1 did.
- **Both repositories are public.** No file, test, fixture, document or commit message carries a path under a person's home, a machine's name, an account or an installed software version. Fixtures use invented paths (`/Users/me/…`) and invented text. The pinned set under `test/fixtures/sheet/set/` is never edited: a test that needs another record builds it in a temporary directory (`seedRecord`, `rewriteState`, `test/support/sheet-records.ts`).
- **A live check runs on the second Mac**, never on the executor's machine: from the working directory and under the host alias the dispatch brief names (they are not written here), with scratch homes under `/tmp`, no credentials copied between machines, a real model only through the gateway that Mac runs on loopback, the model Haiku, and a spending cap the rig enforces (US$0.50 for the whole of this child's live work, the dispatcher's figure; the rig stops before passing it).
- **The hub is a Cloudflare Worker** (`apps/desk-hub`). Everything a suite proves is proven against it in Miniflare in process (`startMiniflareHub`, `test/endpoint/miniflare-hub.ts`), or against its local runner (`apps/desk-web/e2e-hub`), with a driven browser and a virtual authenticator. A run against a deployed hub, and anything on a real phone, needs the owner (M6).
- **The wire takes additions only** (`classifyWireChange`, `src/shared/ipc/wire.ts`). This child adds two commands and one optional input field (§Q2); `WIRE_MINOR` rises by one over whatever master holds at the merge, with its note, and the pinned `wire-manifest.json`, `wire-fingerprint.json` and `routes.json` are regenerated. The pins a registry change meets are listed in C6.1's M1 "As built" (`coverage.test.ts` with `address-paths.json`, `test/support/spine-lists.ts`, `schema/sheet.test.ts`'s count, `e2e/support/cross-build-samples.ts`; the gate adds `e2e:cross-build`). All of this child's registry changes are in M1. The parent's C5 and this composite's C6.2 may each move `WIRE_MINOR` too: whichever lands second merges master and moves its own rise.
- RL2's rules (`src/endpoint/capabilities.ts`): an addition to what crosses the channel is a capability in the endpoint's `h2` and moves `RL2_PROTOCOL.minor` (`apps/org-protocol/src/channel.ts`, 19 at the pin); a peer checks the capability, never the minor. This child's is in M2.
- Light theme is the default; components use tokens only. desk-web's rules are `apps/desk-web/CLAUDE.md`: the cards (`src/cards/`, `src/views/cards/`), push and its landing and the cards routes in `src/shell/layout.ts` are maintained; the grid, the project, session and depth views and the dialogs are frozen and are not edited.

**Files shared with children in flight.** The parent's C5 (pull request 917, not on master) edits `src/services/sheet/service.ts`, `src/services/spine-root.ts`, `src/shared/sheet/model.ts`, `read.ts` and `src/shared/ipc/wire.ts` with its pinned files. C6.2 (authored beside this child) owns `src/main/` and the renderer's store and empties `SHEET_ENDPOINT_ONLY` in `src/endpoint/offers.ts`. This child keeps its code in new files where it can (`src/shared/sheet/bind.ts`, `cards.ts`; `src/endpoint/sheet-cards.ts`, `sheet-count.ts`; `src/mawsd/sheet-watch.ts`) and, in the shared ones, changes only: in `service.ts`, two accessors (`held` and `readVerified`, §Q5 and §Q2) and `registerSheet`'s `sheet.put` handler; in `src/services/sheet/remote.ts`, `admitPut` and two registrations; in `wire.ts`, the minor and its note. It does not edit `model.ts`, `read.ts`, `view.ts`, `offers.ts`' rows or anything under `src/main/`. From C6.2 on every MAWS app lists `rl2.sheet`, so the bodies a device that listed `rl2.sheet` is sent (the attention feed's and list's, the `sheet` feed's) reach the app too: they stay as C6.1 fixed them, and everything this child adds hangs on `rl2.sheet-cards` and the class. A need to change one of them goes to the dispatcher before it is built. A device that lists `rl2.sheet` is fed attention from the machine's `attention.snapshot`, not `attention.list` (C6.2's M1): a stand-in machine this child builds answers both. C6.2's M2 (`0785b35af`) adds: `subs.ts`' `gated` ends a `sheet` sub `not-offered` on a channel lacking `rl2.feeds` or `rl2.sheet`; `REMOTE_NEEDS` names the five `sheet.*` names; `refusalReason` is exported from `remote-unavailable.ts`; in `offers.ts` it removed `SHEET_ENDPOINT_ONLY` alone; `offer-coverage.test.ts`' replacing case pins the offered `sheet.*` names exactly (an offer row under `sheet.` moves that list); `test/endpoint/sheet-world.ts` gains opt-in `feeds`, `bus` and a third `capabilities` argument to `open`; and `test/lane-b/sheet-wire.test.ts` fails if the endpoint moves any body the app reads. Expect merge conflicts in `offers.ts`, `offer-coverage.test.ts` and `sheet-world.ts`; whichever lands second merges the other.

**Facts of the code at the pin** (beyond those C6.1's document lists, which stand).

- **The class today.** `WEB_CARDS` names four commands and `QUERYABLE_BY_WEB_CARDS` three (`authorize.ts`). In `Authorizer.#command` the class is step 3 (a name outside `WEB_CARDS` is `class`), ownership and `#asPending` are step 7, after the floor (step 4), the by-effect grade (step 5) and the policy (step 6), and an act's WebAuthn assertion is step 8 (`Assertions.check`); a call needs no assertion. `#asPending` reads `input.answer` for any name but `sminos.answer` and `sminos.decide`. `#sub` admits the `cards` view by ownership and refuses a `web-cards` device anything else `class`. C6.1 refuses a `web-cards` query of a sheet act `class` in `Queries.#ledger`, before the session is placed.
- **The page sends no query today.** desk-web's `answers.ts` waits `ACK_MS` (10 s) and `DONE_MS` (60 s), calls a missing answer uncertain and offers Retry, which reseals the same operation; `client.test.ts` pins the set of messages the page sends; nothing of an act is kept in the browser's storage. The endpoint's `#query` would admit one for the three names; sminos's binding refuses a `web-cards` asker (`sminosBinding`, `queries.ts`).
- **The page lists no capability** (`cardsIdentity`, `apps/desk-web/src/cards/client.ts`: `capabilities: []`) and reads none of the endpoint's (`channel.peer.capabilities` holds them). Its `cards` subscription (`subscribeCards`) names `{lane, id}` with the listing id, gives 1 MiB of credit (`CARDS_CREDIT`) topped up at half, joins a snapshot's pages and reads the body with hand-written guards (`laneACards`, `laneBCards`, `cards.ts`), which read a body that lacks their field as an empty set. `followCards` opens the subscription again after any end but those in `FINAL`, which holds `unavailable`, `class` and `grade`.
- **A `cards` subscription on lane A needs no upstream** (`PlaneA.#openCards`): it opens for a stopped terminal session with an empty set. **On lane B it is the engine host's stream** (`SessionStreams`, `src/shared/host/stream-catchup.ts`): its opening reads `session.status`, which the engine host answers `unknownSession` for a session it holds no row for (`sessionOf`, `src/engine-host/ipc.ts`), and a failed opening ends the subscription `unavailable` (`#fail`), keeping the stream to open again when a launch of the session shows. So today the cards of a stopped MAWS-run session cannot be held open. Placing any lane B subscription asks the engine host `session.status` (`laneB`, `targets.ts`), which launches a parked engine host, as today.
- **A MAWS-run session is joined, and so listed, only through a live row of the engine host or its remote spawn** (`Members.#join`, `#bySpawn`). The join is kept in memory. After the endpoint starts again, a stopped session that was launched on this Mac has neither, stays unjoined, reports no listing, and its listing at the hub is withdrawn at sminos's `restated`.
- **The notifier** (`Notifier`, `src/endpoint/notify.ts`) holds one count per listing id, tells the hub a change once, and chooses the frame's kind by the number alone: `waiting` when it rises over what the hub was told, `settled` otherwise; an unchanged number sends nothing. `notified.json` (`NotifiedSchema`, a strict object per session, `src/endpoint/state/store.ts`) keeps what the hub was told above zero. The hub stores any frame's number, sends every app socket the whole map, and pushes to the listing's owners for every `waiting` and `wrote` and for no `settled`, whatever the number (`Relay.notify`); the push says the project, the machine, the session and the kind, and no text (`OwnerNotice`). A tap on it opens `/cards/<machine>/<session>` (`apps/desk-web/src/sw/notice.ts`). So the hub needs no change for this child. `HubLink.send` answers true once the frame is in the socket's buffer, which is not the hub having it; the hub answers each heartbeat (`hb`) the link sends, in the connection's order (`#beat`, `src/endpoint/hub-link.ts`).
- **The spine, the endpoint and the daemon.** The endpoint module, its notifier and its hub link live in `mawsd`'s process outside the spine and outlive a release. The spine is released when loaded, quiet and with no session working (`evaluate`, `src/mawsd/spine-seam.ts`); the quiet period is `MAWS_SPINE_QUIET_MS`, else the configured idle exit, else ten minutes. After a release the process stays; it exits to be started again only where `MAWS_SPINE_REEXECUTE=1` (`SPINE_REEXECUTE_DEFAULT` is false), and whenever the daemon is restarted for any other reason. A load asked as `ensure('event')` is one that wakes no engine host; a load asked by a command or by the endpoint's dispatch may (`wantsOf`). The endpoint hears the spine's events through `services.onEvent` while it is loaded (`sheet.changed` among them) and reads the index's bindings synchronously through `sheetSeam` (`src/mawsd/sheet-seam.ts`), which loads nothing. The endpoint's dispatch sets `remote: true` on every machine command, so `sheet.read` answers it nothing (C6.1's N13).
- **The sheet service** watches `<sminos home>/sheet/` (`watchTree`, pruned to directories `isSheetSession` names; the page server writes `sheet/surfaces/` every ten seconds, which the prune leaves out), polls every two seconds while it lives, announces every record it finds at a load's first scan, and resolves `ready` when that scan is done. Its summary carries counts and no question id. A record it cannot read is announced `unreadable` with every count zero. `read` answers the model it last verified when a fresh read could not pair the record's two files (`busy`, `readRecord` in `reader.ts`), which is right for drawing and is no proof of what the record holds now; a scan whose listing of the root fails takes the root as empty (`scan`), and a record that is `busy` at a load's first scan is held by nothing. The sminos home is found by `sminosHome` (`src/services/lane-a/discovery.ts`), which the page server already calls outside the spine (`src/mawsd/sheet-page/serve.ts`).
- **The components already make each Dismiss and each Take back its own call of the host** (`dismiss`, `retract` in `SessionSheet.tsx`, each one `run` of one line), and a Send one call. A host's refusal with `why: 'refused'`, `'no-sheet'` or `'unavailable'` releases the hold and keeps the drafts; any other failure holds the same lines to be sent again under the same keys (`settle`, `memory.ts`). A Send whose attempt this window does not know is offered again (`isKnown`, `attempts.ts`).
- **desk-web** has no sign-out action (Cloudflare Access signs a person in; `signInAgain` reloads). Nothing checks that the device's record in the browser is the signed-in member's: `startDevice(me)` reads the record by org, and the channel and the board are opened as the record's member whoever `/api/me` says is signed in, with no gesture for a read. Unpairing is the Device panel's Forget (`DeviceController.forget`, `apps/desk-web/src/cards/register.ts`). It keeps the device's record in IndexedDB by org and a few flags in `localStorage` under `desk.`; nothing it stores is keyed by member or machine. `src/renderer/src/sheet` already resolves in desk-web's build (`apps/desk-web/src/sheet-import.test.tsx`); its stylesheet does not name that directory as a class source. Its routes are `parseRoute` and `routePath` (`src/shell/layout.ts`): `/cards` and `/cards/<machine ref>/<session>`, the session a listing id.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section.

**The class and the floor**

- **V1 · For the class, every answer on a sheet path short of ownership is `class`, reached by the same reads.** A `web-cards` request on a row whose target rule is `sheet`, and its query, is answered one of: the result (the member owns the session, at the decision and at the hand-over); `unavailable` (the bindings cannot be read, asked before any session is looked at, so alike for every id and for none); what steps 1 and 2 answer from the request alone (`not-offered`, `act-required`, `malformed`); `step-up` (the assertion, checked last, only for an owner); the policy's refusals (`state-too-old`, `read-only`), only for an owner; or `class`. An id that places nowhere, a session the member holds nothing on, one they view and one they may converse with all answer `class`, after the one `sheet.session` and the one owners read a placed id costs (C6.1's rule in step 4). So ownership is judged in step 4 for these rows, before the by-effect grade and the policy, and not in step 7: step 7's place would let a member who converses with a session they do not own hear `read-only`, which says the session exists and where they stand on it, for a class that may know only what it owns. The reason is one rule a walk can check (M4): for the class there is no refusal of a sheet whose reason or path differs by anything but ownership. A session's own binding whose read throws after the bindings' readiness held is `class` for the class on the call, the act and the query (ownership was not established, and `unavailable` is the machine's condition, asked before any session). It is the composite's §2 rule for lists, where a row whose binding cannot be read is withheld as one the caller may not view, applied to the single-session paths; an owner hearing `class` in that rare fault is the price §2 already pays. C6.1's native paths keep their answer (M2's review, 2026-11-29; the dispatcher's ruling).
- **V2 · Ownership is part of the standing step.** `SessionRanks` gains `owns(placement)`, read as `holds` is, and the standing step judges `'own'` beside the ranks (§Q3). Every hand-over on a `web-cards` channel judges at `'own'` and tells a caller who lost it `class`; every hand-over on a native channel is C6.1's, unchanged. One function maps a channel's class to its floor and its word for `lost`, so no path chooses them itself.
- **V3 · The class names two commands of the sheet: `sheet.body` as a call and `sheet.put` as an act, and may query its own put.** Both join `WEB_CARDS`; `sheet.put` joins `QUERYABLE_BY_WEB_CARDS`. The view, the lookups, `sheet.list` and both feeds stay `class`; `sheet.read` and `sheet.upload` stay `not-offered` for everyone.
- **V4 · A body for the class is one reference of a question that is open now.** A `web-cards` `sheet.body` whose `of` is not the `ref` form is `class` at the endpoint, from the input alone, in the class's own step (step 3, with the names the class may ask), before any session is placed and with nothing asked of the machine. A `ref` is forwarded to the machine as a command of its own, `sheet.cardsBody` (§Q2), which serves the body only where that hash is a reference of a question in the model's `open` now, and says otherwise that it is not allowed, which the endpoint answers `class`. The hash is what is checked: a file that is the reference of both an open and a closed question is the same bytes. A separate command and not a field on `sheet.body`: the class is known to the endpoint and not to the handler of a call, and a field the caller could omit would be a rule the caller chooses.
- **V5 · The phone's query of a sheet act is placed as a native asker's is, and judged at ownership.** `Queries.#ledger` no longer answers a `web-cards` asker before placing: it makes the same reads in the same order for both classes, and for a `web-cards` asker every outcome but a reply to an owner is `refused {reason: 'class'}`: another member's operation, an id no record names now, a session the member does not own at the hand-over. (For a native asker those stay `grade`, as C6.1 built.)

**The binding (Y4)**

- **V6 · The digest is SHA-256 over the canonical JSON of the question's own fields** (§Q1): the fields the person reads and, of each reference, what its viewer shows and reads it by (its hash, its path, its kind and its lines), never what moves without the question changing (`queued`, `handle`, a reference's `changed`). It is computed with WebCrypto, which the page and the daemon's Node both have, so one function in `src/shared/sheet/` serves both without a Node builtin.
- **V7 · The bound rides in the act's args, beside the lines** (`sheet.put`'s optional `bound`), so the passkey assertion, which is over the action's digest, covers it. The sheet's rule already refuses an act that carries a `context` or a `requestDigest` (C6.1's §P4), and the phone's put sends neither.
- **V8 · The machine side checks every line before the door** (`admitPut`'s `web-cards` branch, §Q2), on a model verified by that read and never on one kept from an earlier read (a read that cannot verify the record now refuses the act as `busy`, which holds the lines to be sent again; the same holds for the body of V4, which then answers `unavailable`): a line whose key the record already knows passes unchecked; an answer or a dismissal needs its bound entry, the question open now with that revision and that digest; a retraction needs its target queued in the record as an answer or a dismissal; a line that names an image is refused (the phone cannot paste, so an image path in a phone's line names another surface's upload). One failing line refuses the act with one fixed sentence, `why: 'refused'`, which the components answer by releasing the hold and keeping every draft (so the person sees the sheet as it is now and sends again under new keys). The sentence does not say which line failed.
- **V9 · A native device's `bound` is not read.** Its put is admitted as C6.1 built it.

**The part and the subscription**

- **V10 · `rl2.sheet-cards` is listed by the endpoint and by the page, and everything new hangs on both.** The endpoint lists it from the build that serves the part, the two rows for the class and the count. The page lists it in its `h1` from the build that draws the part. Where both listed it on a channel (`sheetCardsListed`): the part is sent on a `cards` subscription, and a stopped MAWS-run session's subscription is held open (V13). Where the page did not: nothing of the part is sent (today's page would read its body as an empty card set and blank its cards). The page asks nothing of the sheet from an endpoint that did not list it. With `rl2.sheet-cards` withheld (`MAWS_E2E_ENDPOINT_WITHOUT`), the endpoint is, to every peer and to the hub, an endpoint with C6.1 alone: the class is `class` on every sheet name, no part, no sheet count. With `rl2.sheet` withheld it lists neither.
- **V11 · The part is a third stream on the `cards` subscription, apart from the plane's.** It is supplied by the spine's sheet service through one new main-only read (`sheet.cards`, §Q2), sent as snapshots under keys of its own, and handed over by C6.1's rule for a message that can wait (§P6 there): every message of it carries, as its `stands`, the standing step called again at the take. It names the engine session id a put takes. The view's own pages are used as they are (`takePage` on the page's side), so a sheet of two pages arrives as two snapshots and the page holds a cut only when it holds all of it.
- **V12 · What the part says when it cannot be judged.** The bindings not readable is told as a state of the part, `unavailable`, with no predicate: it is the machine's condition, read before any session is looked at, said only on a subscription the caller owns. Only that, and it is asked as such: the step called with no session (`NO_SESSION`), which reads the bindings' readiness and looks at no session. The step's `unavailable` for the session itself (its binding's read throwing after the readiness held) is not that: nothing is said for it, and it is deferred. A read of the session's pages that fails is something of that session's sheet, so what is said of it is handed over as a page is, under the same predicate at the take, and to a caller who lost the session meanwhile it is never said. The endpoint then works the part out again on the subscriptions' re-check backoff, each retry asking `sheet.session` with no session (a load trigger, C6.1's `Deferral`). The subscription is never ended `unavailable` for the sheet's sake, since the page reads that as final and today's cards ride on the same subscription. A message that no longer stands at the take ends the subscription `behind` (`Subscription.next`), which the page answers by opening it again; the opening is authorized afresh, so a caller who lost the session is refused `class` there and is told nothing more. That is also how the phone recovers what an output that names several sessions leaves out unsaid (the composite's §2): the part names one session, so a binding that cannot be read is `unavailable` for it, retried by the endpoint, and never a row silently short.
- **V13 · A stopped MAWS-run session's `cards` subscription stays open.** Where both listed `rl2.sheet-cards`, plane B answers the opening of a `cards` subscription whose session the engine host holds no row for with `subbed snapshot` and an empty set, and keeps the subscription; `SessionStreams` opens the stream itself when a launch of the session shows. Only the answer that the host holds no such session is taken so; a host that cannot answer ends the subscription as today. On any other channel nothing changes. The change is in `src/endpoint/plane-b.ts`, not in `stream-catchup.ts`, which `mawsd`'s own front streams by.
- **V14 · A pending outcome in the part carries its receipt** (`cardsOutcome`, §Q1): the text cut as the card's receipt cuts it, no image, no text file. A queued answer on an open question is sent as the view has it, since the phone may edit or take back what is queued.

**The count and the push (Y3)**

- **V15 · The sheet's contribution is the waiting questions' ids, read by the endpoint through a synchronous seam.** The notifier needs ids and the summary has none; `sheet.read` answers a remote context nothing; and a command dispatched to read them would make the load one that may wake an engine host. So `mawsd` hands the endpoint a second seam beside the bindings (`DaemonServices.sheets`, §Q5), which reads what the sheet service last verified, loads nothing and wakes nothing. The endpoint hears *that* a sheet changed from `sheet.changed`, the machine's event, as the `sheet` feed does, and reads *what waits* from the seam in the same step. It reads neither feed: not the `sheet` feed (whose snapshot the code sends as `{ sessions: SheetSummary[] }`; C6.1's document words it otherwise, and nothing here rests on it), and not the attention feed, whose sheet items stand under the machine's index's app session, an id no listing carries. A sheet is joined to a listing by the resolver alone (V21).
- **V15a · The push does not read silence.** The attention service marks every question found at a daemon's first scan silent, the one that woke a quiet machine included: that mark is the app's rule for its own notice. The notifier never reads it. What pushes is an id that is not counted (V16), so the question that loaded the spine is in that load's first scan, silent to the app, and pushed.
- **V16 · The number is a sum of two parts per listing id, and the frame's kind is chosen by what is new, not by the number** (§Q5's table). The requests' part keeps today's rule (a rise is `waiting`). The sheet's part pushes when it holds a waiting id that is not counted, once for the ids one observation adds, whatever the number does. A number that changes with nothing new to push (a restatement after a restart, a baseline, an answer given) goes as `settled`, which the hub stores without pushing. What is kept on disk of a sheet is what the hub is known to hold of it, and it moves only at that knowledge: the hub's answer to a heartbeat the link sent after the frame, on the same connection (the fact above; the link numbers its frames and each heartbeat remembers the last one before it, so an answer confirms exactly the frames before its heartbeat). Between a frame's sending and its confirmation its ids are in flight: they are not sent again on that connection, and they are not yet counted. A connection that ends with a frame in flight has its listings told again at the next welcome, whatever their number; a process that stops with one in flight finds, at its start, the kept stamp behind the disk (so the watch loads) and the two files apart (V17), and tells again. So nothing this machine observed is lost between it and the hub's relay: not a push, and not a number that fell. The one way an ask pushes twice is a connection or a process that ends between the relay taking a frame and this machine learning it. What this does not cover is the hub itself: the relay taking a `waiting` is not the push having gone, and a push the hub then fails to dispatch (its registry or the push service failing, which it logs) is lost there, as every push is today. Exactly once, and a push that survives the hub's own failure, would each need the hub to keep an opaque id per push; this child does not change the hub (the composite's §6 rules it so: "once" is held from the machine to the hub's relay, and a per-push id was weighed and deferred). A counted question stays counted while it is live: an answer queued on it and taken back makes it wait again and pushes nothing.
- **V16a · What a member who does not own a session is sent does not change in kind, and the hub is not changed.** The hub sends every app socket of the machine one presence frame for each `notify`, with the session's number and the frame's kind, today: a member who does not own a listed session already sees every change of its number as a frame, and whether it rose. (Not every change of its requests: one request replaced by another inside a set sminos restates leaves the number, and today sends nothing.) This child sends a `notify` whose number is the one before it (a question answered while another arrives), so such a member is sent a frame where the number did not move, and can read from it what they read today from a settle followed by a raise: that something changed on a listed session. The composite's §6 now says so (its writer's ruling, at the pin): such a member may receive frames of today's kinds more often. A hub that does not send presence for an unchanged number was weighed and lost: it is a change to a deployed Worker and to every page's board for a disclosure that is today's in kind, and the kind of the stored row would still show at the next frame.
- **V17 · What is kept: `sheet-counted.json`, beside `notified.json`.** Per engine session: the listing id its number was last told under, the sheet's part of that number, the counted ids, and the record's stamp when they were taken. A file of its own, because `notified.json`'s schema is strict and a build before this one, reading a field it does not know, would drop the whole file. A file that is absent or does not parse is "nothing kept": the first whole set after it is counted without a push (the composite's baseline), and then written. After a restart the requests' part of a listing is what `notified.json` says the hub was told less the sheet's part kept here, so whichever source restates first leaves the other's part standing. The two files move at different moments on purpose: `notified.json` at a frame's sending, as today, and `sheet-counted.json` at its confirmation (V16), each entry keeping the whole number of its listing's last confirmed frame. So the two disagree on a listing's number exactly when a frame was sent and not confirmed, and a start that finds them so tells that listing again whatever its number, once its requests' source has restated (which every start brings: sminos restates each project's set after its welcome, the engine host its whole set at each link). A sheet's part that was confirmed is carried in a sum unchanged whenever the requests' part moves, also while the spine is cold: it is the number the hub already holds. A sheet's part changes, and a `waiting` goes on a sheet's account, only under a placement the resolver made in this process.
- **V18 · The watch outside the spine compares stamps and asks for a load; it reads no record.** `src/mawsd/sheet-watch.ts`, started by the endpoint only while it counts. It follows `<sminos home>/sheet/` with `watchTree` under the service's own prune, and makes a slow pass that does not depend on file events (`SHEET_WATCH_POLL_MS`, 60 s). While the spine is not loaded, a record whose stamp is not the stamp kept for it, a record with none kept, or a kept one that is gone, is an event that loads the spine (`ensure('event')`: no engine host is woken). A difference is retired only by its disposition: the notifier taking that record's stamp, which it does when the sheet was placed and told, when it places nowhere, when its record cannot be read, and when it is gone, and does not do while the bindings cannot be read. Until then the watch asks again, on a backoff in elapsed time (one minute, doubling to a cap of ten) that is kept on disk with the kept stamps, so a load that was refused, yielded, or left the binding unreadable is tried again with no further change on disk, no channel and no restart, and a machine whose index stays broken loads at most once in ten minutes for it, also where the daemon is started again after every release. The watch lists records by the service's own rule (one function for both), so no directory the service will never take can be a difference. The stamp kept is the service's own, the one its scan compared before the read that verified the model (`held()`, §Q5), so the mark never runs ahead of what was read, and a start with nothing changed loads nothing, also where the daemon is started again after every release.
- **V19 · With nothing kept, the watch asks for one load at once.** The baseline is taken at the first start of a build that counts and not at the first question after it, so the first question asked after an upgrade is pushed.
- **V20 · Unknown is never read as gone.** A record that cannot be read leaves its contribution as it stands: the seam says it has no ids to give; the notifier neither settles nor pushes for it; a question that was counted stays counted, and the session's part says the sheet is unreadable (§Q4). The same for a record the scan saw and has not verified (`busy`). A whole set settles a kept sheet only on affirmative evidence: a scan that listed the root and did not list that record, or a model that holds nothing waiting. A scan whose listing failed, a home that could not be found, and a session whose binding cannot be read in that pass settle nothing; the last is placed again on the source's own backoff.
- **V21 · A MAWS-run session's sheet is told under the app session id the resolver gives; the join follows the resolver, and across a restart the listing is held, not made again.** `sheetPlacement` over the bindings and the record source gives the listing id: the engine session's own for a terminal session, the app session's for a MAWS-run one; a sheet that places nowhere is held untold. Two additions to `Members` keep a stopped MAWS-run session on the board (the fact above). *While the spine is loaded:* where the sheet source places a MAWS-run session whose member is held unjoined, the member is joined to the app session the resolver names in that step, as a live row would join it, and reported as any joined member is. *At a start, with the spine cold:* nothing is joined and nothing is signed. A MAWS-run member that sminos restated, that neither a live row nor its spawn places, and whose engine session has a listing id kept in `sheet-counted.json` with a number above zero, has that listing left as the hub holds it, where the listing still says what the restated member says: the member is not private, its project is the listing's and is relayed, and its owners resolve to the listing's owners (what `Listings` would sign for this frame, asked without signing). Otherwise it is withdrawn at `restated` as today, so a stopped session made private, moved, or given another owner while the endpoint was down does not keep its row. The kept id is a hint that a listing should stand, never authority to publish: no listing is signed under it, no sheet's part is changed and no `waiting` goes on a sheet's account under it (V17), and it reads nothing of the machine, so it loads no spine. The hold ends at the first of: the source placing that sheet (the resolver's word then decides, by the join above or by a withdrawal); a live row or a spawn placing any member on that app session (theirs is the listing); the sheet found gone or with nothing waiting; the member gone. A join by the kept id was weighed and lost: `Members.#report` reads the session's record from the spine, which is a load at every start, and a join signs a listing with that member's owners, which after a `/clear` could be another engine session's audience.
- **V22 · The count counts what waits, so a session whose questions all have queued answers leaves the board.** That is the parent's §8.1 rule for every list of what waits on the person ("a queued answer counts as waiting nowhere"). Its Take back stays in the session's sheet, which the page shows while it is open and at the session's address (V24). It was put to the owner: the session leaves the phone's board, as planned (the coordinator's answer, 2026-11-29).

**The page**

- **V23 · The page keeps a Send before it leaves, and reads an unsure Send's fate by query before it asks for another gesture.** What it stores for a Send is its lines, its bound, and the act's operation id and time (§Q6). A Send with no `done` (a dropped channel, a reload, the page's own timeout) is queried under that id: `done` settles it; `refused` and `not-received` release or fail it by §Q6's table; `in-progress` is asked again, for as long as the machine's own bound on a put (25 s) plus the page's margin. Only then is "Send again" offered, which is a new act under the same keys and the same bound (V8's first rule answers it with what became of the lines). A query needs no assertion, so settling costs no gesture. What the page stores of a Send (its lines and their bound together) lives exactly as long as the components hold those lines: it goes when the hold is released and not before, so a Send held to be sent again always goes with the bound it was first sent with. The verdict the door or the query gave each key is kept too, since the phone has no lookup: it is what tells the components what became of an act (§Q6). Everything the page stores for a sheet is keyed by the member, the device's pairing, the machine and the engine session together; it is removed at Forget and whenever the page starts under another member or another pairing, and is shown only on a model read on a subscription of the same member and pairing.
- **V23a · The device's part runs only for the signed-in member.** Where the member `/api/me` names is not the member of the device's record in the browser, the page starts nothing of the device: no channel, no board, no cards, no sheet, no stored memory read; the first member's stored sheet keys are removed at once, and the Device panel says whose pairing this is not and offers its Forget, after which the browser pairs as today (the record store has one slot per org, and pairing over a record is refused). That closes the case the composite's acceptance names (a second member in the same browser) at its root: the first member's key is still in the browser, and a read needs no gesture, so sweeping drafts would hide nothing a channel could not fetch again. It also changes today's cards for that case, on purpose: today they are drawn for whoever is signed in.
- **V24 · The session's address is `/cards/<machine ref>/s/<engine session id>`.** It opens that session's cards, where its sheet is. It is the address C6.4's registration will print (`url` being `<the web app's origin>/cards/<machine ref>`, followed by `/s/<session>`), and it serves a terminal session, whose listing id is its engine session id; a MAWS-run session is reached from the board and from a push. Where the member's listings do not name that session on that machine it draws the composite's page. Copy, each a decision the owner sees on the built screens (M6): the title **"This session is not on your cards."**, under it **"Answer its questions in its terminal: `sminos sheet`."**; for the part's `unavailable` state, **"This Mac cannot show its sheets right now."**; for an unreadable sheet, the components' own sentence (`SHEET_WORDS.unreadable`); and §Q6's three: the Device panel's sentence for another person's pairing, and the two notes for an act that was not applied.

## Interfaces and Dependencies

Each section names the milestone that builds it. A later milestone consumes a name only from an earlier one.

### §Q1 · The bound and the phone's cut, in `src/shared/sheet/` (M1)

Pure, as `read.ts` and `view.ts` are: no Node builtin, no DOM. `bind.ts` uses `globalThis.crypto.subtle` and `canonicalize` from `org-protocol` (RFC 8785, as `src/shared/host/request-digest.ts` does); the components import neither file, so the local page's bundle does not grow.

`src/shared/sheet/bind.ts` (Y4):

    export const SHEET_BOUND_MAX = 50;   // one per line of a Send (SEND_MAX_LINES)
    /** What a phone's put says beside one answer or one dismissal line: that line's key, and the question as the view gave it. */
    export const SheetBoundSchema = z.strictObject({ key: <the line's key pattern>, id: <the question id pattern>, revision: z.number().int().min(1), digest: z.string().regex(/^[0-9a-f]{64}$/) });
    export type SheetBound = z.infer<typeof SheetBoundSchema>;
    /** The value a question's digest is taken over. */
    export function boundQuestion(question: SheetQuestion): unknown;
    /** Lowercase hex SHA-256 of the UTF-8 bytes of canonicalize(boundQuestion(question)). */
    export function questionDigest(question: SheetQuestion): Promise<string>;
    export const BOUND_REFUSED = 'The sheet changed since this was shown. Nothing was sent.';
    /** The machine side's check of a phone's put (V8): null where every line is admitted, else BOUND_REFUSED. */
    export function checkBound(model: SheetModel | null, lines: readonly SheetLine[], bound: readonly SheetBound[]): Promise<string | null>;

`boundQuestion` answers exactly:

    { id, revision,
      asker: 'main' | { agentId, name },
      question, header: header ?? null,
      options: options.map(o => ({ label: o.label, description: o.description ?? null, preview: o.preview ?? null, recommended: o.recommended === true })),
      multiSelect, context: context ?? null, askedAt, callId,
      references: references.map(r => ({ sha256: r.sha256, path: r.path, kind: r.kind, lines: r.lines ?? null,
                                         startLine: r.startLine ?? null, numLines: r.numLines ?? null, mediaType: r.mediaType ?? null })) }

`checkBound`, line by line, the first failure answering for the act:

| the line | admitted when |
|---|---|
| any, its key among the model's `sent` (queued or with a verdict) | always: the step answers it with what became of it |
| `answer` or `dismiss` | no `images` on it; exactly one `bound` entry has its key; that entry's `id` is the line's; for an answer the entry's `revision` is the line's; a question with that id is in `model.open` at that revision; and `questionDigest` of it is the entry's digest |
| `retract` | its `target` is a key of `model.sent` whose state is `queued` and whose kind is `answer` or `dismiss` |
| any, `model` null | never |

A `bound` entry that names no line of the act refuses it too (a put says nothing it does not use).

`src/shared/sheet/cards.ts`:

    /** A pending outcome as the phone's part carries it (V14). */
    export function cardsOutcome(outcome: SheetOutcome): SheetOutcome;
    /** The phone's items: viewItems(model) with each `pending` item's outcome mapped by cardsOutcome. C6.1's cutPages cuts them. */
    export function cardsItems(model: SheetModel): SheetViewItem[];
    /** The hashes a phone may fetch a body for: every reference of every question of model.open (V4). */
    export function cardsReferences(model: SheetModel): ReadonlySet<string>;
    /** The ids the count counts: every question of model.open with no `queued` on it, in the model's order. */
    export function waitingIds(model: SheetModel): string[];
    /** The ids of every question not closed: model.open's and model.hidden's. A counted question stays counted while it is here (V16). */
    export function liveIds(model: SheetModel): string[];
    /** A door's entry for one line as the model's `sent` would hold it: null for `queued` (the view's own queued lines say that); `applied` as `accepted`; any other state under its own name, with the verdict's fields the entry carries. */
    export function sentOfPut(entry: SheetPutEntry): SheetSent | null;
    /** One message of the part on a `cards` subscription (§Q4). */
    export type SheetCardsBody = { sheet: { state: 'page'; page: SheetViewPage; unreadable: boolean } | { state: 'unavailable' } };
    export const SheetCardsBodySchema: z.ZodType<SheetCardsBody>;

`cardsOutcome` answers a dismissal as it is, and an answer with `text` set to `picks.length > 0 ? '' : receiptOf([], text)` (`words.ts`), `images` to `[]`, and no `textFile`; every other field as it is. So `OutcomeCard` draws the same receipt from it as from the original, and nothing longer than a receipt crosses.

### §Q2 · The wire and the machine side (M1)

Additions only. `src/shared/ipc/schema/sheet.ts`, its names and grades:

    sheet.cards      { session, page?: int ≥ 0 }   → { page: SheetViewPage, unreadable: boolean }
    sheet.cardsBody  { session, ref: <sha256> }    → { allowed: false } | { allowed: true, body: SheetBody }
    sheet.put        { session, lines, bound?: SheetBound[] ≤ 50 }     (the one new field)

`sheet.cards` and `sheet.cardsBody` are graded `internal` and join the main-only names (`MAIN_ONLY_COMMANDS`), as `sheet.session` did: only the endpoint asks them, for a request it has already admitted, and no offer row names them. Every `owner` is `'machine'`. `WIRE_MINOR` rises by one; its note names the two commands and `sheet.put`'s `bound`.

`src/services/sheet/remote.ts`:

    export function cardsPage(service: Pick<SheetService, 'read' | 'door' | 'summary'>, session: string, page: number): Promise<{ page: SheetViewPage; unreadable: boolean }>;
    export function cardsBody(service: Pick<SheetService, 'readVerified' | 'body'>, session: string, ref: string): Promise<{ allowed: false } | { allowed: true; body: SheetBody }>;
    export function admitPut(clientClass: 'native-mac' | 'web-cards' | undefined, read: () => Promise<{ fresh: true; model: SheetModel | null } | { fresh: false }>, lines: readonly SheetLine[], bound: readonly SheetBound[] | undefined): Promise<SheetPutResult | null>;

`SheetService` gains `readVerified(session): Promise<{ fresh: true; model: SheetModel | null } | { fresh: false }>`: the model this call's own read of the record verified (null: no record, or one it cannot read), or `fresh: false` where the read could not verify the record now (`busy`). It announces as `read` does. What admits a write or a body is `readVerified`; what is drawn is `read`.

- `cardsPage` is `viewPage` with `cardsItems` in place of `viewItems` (one function with the items' maker as its argument is the executor's call), so its cut, its pages, its stubs and its door are C6.1's. `unreadable` is true where the service holds the record as unreadable (its summary says so); the page is then the `exists: false` page.
- `cardsBody` reads the model through `service.readVerified`; `fresh: false` fails the command (the endpoint answers a failed machine read `unavailable`, under its standing check); a null model, or a `ref` outside `cardsReferences(model)`, answers `{ allowed: false }` and reads no file; else `{ allowed: true, body: await service.body(session, { ref }) }`.
- `admitPut` answers null for `'native-mac'` without calling `read` (V9); for `'web-cards'`, a read that is not fresh answers `{ ok: false, why: 'busy', message: 'The sheet is being written. Try again.' }` (the components hold the lines to be sent again), and a fresh one `checkBound(model, lines, bound ?? [])` made a refusal `{ ok: false, why: 'refused', message: BOUND_REFUSED }` or null; for an absent class, C6.1's refusal. It is called before `service.put`, so before the door.
- `registerSheet`'s `sheet.put` handler, for a remote context: as C6.1 built it, with `admitPut` awaited and given `() => service.readVerified(session)` and the input's `bound`; admitted lines are stamped `byOf(op.clientClass)` and passed to `service.put` without `bound`. A local caller's `bound` is ignored.
- `registerSheetRemote` registers `sheet.cards` and `sheet.cardsBody`.

### §Q3 · The class at the endpoint (M2)

`src/endpoint/authorize.ts`:

- `WEB_CARDS` gains `'sheet.body'` and `'sheet.put'`; `QUERYABLE_BY_WEB_CARDS` gains `'sheet.put'`.
- `SessionRanks` gains `owns(placement: Placement | LaneASession | SheetPlacement): boolean`: false for a null placement or once not `current()`, else `owns(recordOf(…), member, owners)`, read where `holds` reads.
- Step 4, for a `web-cards` caller on a row whose target rule is `sheet` (V1): an `unknown` placement is refused `class` after the owners read C6.1 put there; a caller below the floor is refused `class`; a caller at the floor who does not own the session is refused `class`, there. `PastFloor` gains `own?: true`, set for the class, so a refusal reached past the floor is judged again at ownership before its `ack`.
- Step 3, with the class's names: a `web-cards` `sheet.body` whose `input.of` is not the `ref` form is `class` there (V4), before step 4 places anything. Step 2 has already refused, for every class, an input that does not hold to the command's schema (a session that is no session id among them): `malformed`, with nothing read.
- Step 7: nothing more for either name (ownership stood in step 4; the bound is the machine side's). `#asPending` is asked for neither.
- `#query`: unchanged but for the set; a `web-cards` asker who does not own the placed session is `class` there already.

`src/endpoint/sheet-standing.ts`:

    export type SheetFloor = SessionRank | 'own';
    export type SheetVerdict = { is: 'holds'; lane: 'A' } | { is: 'holds'; lane: 'B'; appSessionId: string } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
    export type SheetStanding = (session: string, floor: SheetFloor) => SheetVerdict;
    /** A channel's floor on a sheet path that a native device takes at `grade`, and the reason a caller who lost it hears. */
    export function classFloor(clientClass: DeviceClass, grade: SessionRank): SheetFloor;   // 'own' for web-cards, else grade
    export function lostAs(clientClass: DeviceClass): 'class' | 'grade';

`standingOver` judges `'own'` by `ranks.owns(placement)` and a rank by `ranks.holds`, with every read and every order as C6.1 built them; a lane B verdict carries the placement's app session id.

How each path uses them (one rule: wherever C6.1's code judges a sheet path at a rank and answers `grade` for `lost`, it now asks `classFloor(channel.clientClass, <that rank>)` and answers `lostAs(channel.clientClass)`):

| path | for a `web-cards` channel |
|---|---|
| `Calls.#sheet` (`sheet.body`) | admission and the result's hand-over at `'own'`; `lost` is `class`. The call is forwarded to the machine as `sheet.cardsBody { session, ref }` and never as `sheet.body`; `{ allowed: false }` is `class`; an allowed body goes through C6.1's too-large rule and `RemoteSheetBody` |
| `Actions`, a sheet row | admission at `'own'` (`lost`: `ack refused`, `class`); the refusal past the floor judged at `'own'`; the completion at `'own'` (`lost`: `done` with `{ state: 'unknown', reason: 'class' }`). The claim carries `clientClass` as C6.1 built it |
| `Queries.#ledger` and `#sheetReply` | V5: no answer before placing; another member's operation, a null placement and `lost` at `'own'` are each `refused {reason: 'class'}`; `unavailable` as for anyone |
| `sheet.view`, `sheet.lookup`, `sheet.list`, the `sheet` and `attention` feeds | `class`, as C6.1 built |

`src/endpoint/capabilities.ts`: `ENDPOINT_CAPABILITIES` gains `'rl2.sheet-cards'` (never listed while `rl2.sheet` is withheld); `RL2_PROTOCOL.minor` rises by one. `endpoint.ts` gives the subscriptions, `Calls`, `Actions`, `Queries` and the sheet source one predicate each of them asks:

    /** Both sides listed `rl2.sheet-cards` on this channel: the device in its `h1`, this endpoint in the `h2` it sent. */
    sheetCardsListed(channel: RemoteChannel): boolean
    /** This endpoint serves the phone's rows and counts sheets: `rl2.sheet-cards` is not withheld. */
    sheetCardsOffered(): boolean

While `sheetCardsOffered()` is false the authorizer is built with `WEB_CARDS` and `QUERYABLE_BY_WEB_CARDS` as C6.1 has them (V10), by the same switch that drops the sheet's rows while `rl2.sheet` is withheld.

### §Q4 · The part on a `cards` subscription (M2)

`src/endpoint/sheet-cards.ts`, opened by `Subscriptions.start` after the plane's `open`, for a subscription whose view is `cards` on a channel where `sheetCardsListed` holds, and closed with it. `Subscription` gains one hook, `onCleared`, called by `clear()`: both planes clear a stream that outgrew its backlog, which would drop the part's queued pages unsaid.

**Its session.** The engine session the part is of: for lane A, the subscription's session id; for lane B, the engine session authorization placed the subscription on (`sub.target.session`). **Its step** (the part's `Admits`, over §Q3's verdict at `'own'`): `holds`, and the placement is this subscription's own session, lane A for a lane A subscription, and for a lane B one lane B with `appSessionId` equal to the subscription's session id. So after a `/clear` the old engine session's sheet is not sent on the app session's subscription, and the subscription opened again is placed on the new one.

**What it sends**, each a `snap` at a position of its own (`epoch: 'sheet:<this endpoint's boot>'`, its own `seq`), whose body is a `SheetCardsBody`:

| key | body | `stands` |
|---|---|---|
| `sheet:<n>`, one per page of the cut | `{ sheet: { state: 'page', page, unreadable } }`, the pages `sheet.cards` answers, read from page 0 until one cut is held whole (a page of another cut starts the read again) | the step, at the take |
| `sheet:state`, for the bindings not readable (the step's `unavailable`, or the preparation throwing) | `{ sheet: { state: 'unavailable' } }` | none (V12): nothing of any session was read |
| `sheet:state`, for a read of the pages that failed | the same body | the step, at the take, as a page's: it follows a read of this session's sheet |

Before a new cut is queued, every snapshot of the part not yet begun is dropped (`dropSnapshot`), so only the latest cut waits for credit; a page begun is finished, and the page's `takePage` leaves a cut it holds only part of out.

**What it hears.**

| it hears | it does |
|---|---|
| opened | prepares its standing check (`prepareSheetStanding`); calls the step; `holds`: reads the pages and queues them; `unavailable`, or the preparation throws: queues the `unavailable` state once and defers (`Deferral`, each retry asking `sheet.session` with no session); `lost`: sends nothing (the subscription's own re-check decides it) |
| `sheet.changed` for its session (the machine's event) | reads the pages again; queues them only where their JSON differs from what the device holds or is to hold |
| `session.changed`, `session.removed`, `accessChanged`, a record's change | calls the step now for what is queued: what no longer holds is unqueued; if the device holds a cut that no longer holds, the subscription ends `behind`; `moved` prepares the check again under a hold of the subscription |
| `onCleared` | queues its current cut again |
| a deferred retry | as opened |
| closed | drops everything; a pending read's answer is ignored |

A read of `sheet.cards` that fails is the `unavailable` state under the predicate (the table's last row) and a deferral. Nothing of a sheet is read for a subscription until its step answered `holds` in the same turn the read is dispatched. One rule covers both: whatever the part queues after a read of the session's sheet was dispatched, a result or a failure, carries the step.

**The stopped MAWS-run session** (V13), in `src/endpoint/plane-b.ts`: for a `cards` subscription on a channel where `sheetCardsListed` holds, a stream that ends `unavailable` before it was answered is asked `session.status` once more; the engine host's answer that it holds no such session makes the plane send `subbed {mode: 'snapshot', epoch: 'stopped', seq: 0}` and the snapshot `{ pendingItems: [] }` under the key `cards`, and keep the subscription; any other answer ends it as today. A later opening by `SessionStreams` (a launch shows) sends its own `subbed` and set, which replace these.

### §Q5 · The count and the push: Y3 (M3)

**The seam**, handed to the endpoint as `DaemonServices.sheets` (`src/mawsd/endpoint-seam.ts`), built in `src/mawsd/sheet-seam.ts` and `sheet-watch.ts`; its types are exported from `src/endpoint/index.ts`, as `SheetBindingSource` is:

    /** One record the scan listed. `ids` and `live` null: the service holds no verified model of it now (unreadable, or seen and not yet verified): V20. `stamp` null: never read. */
    export type SheetWaiting = { ids: readonly string[] | null; live: readonly string[] | null; stamp: string | null };
    /** What the sheet service holds after a scan. `complete` false: its last listing of the root failed, or no home was found; then `records` proves no absence. */
    export type SheetHoldings = { complete: boolean; records: ReadonlyMap<string, SheetWaiting> };
    /** The watch's unresolved differences: a digest of them, when a load was last asked for them (epoch ms), and how many times. */
    export type SheetRetry = { of: string; at: number; tries: number };
    export interface SheetWaitingSource {
      /** By engine session id; null while the spine is not loaded or its sheet service's first scan of this load is not done. Synchronous; loads nothing. */
      all(): SheetHoldings | null;
      /** One record the service holds or its last scan listed; undefined where neither; null as `all`. */
      of(session: string): SheetWaiting | undefined | null;
      /** Called after a load's first scan, and after any later scan whose completeness or whose set of records is not the scan's before it. Returns its removal. */
      onInventory(listener: () => void): () => void;
      /** Starts the watch outside the spine (V18). `kept` answers the stamp kept for each engine session, or null for nothing kept (V19); `retry` is where its backoff is kept. Returns its stop. */
      watch(kept: () => ReadonlyMap<string, string> | null, retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void }): () => void;
    }

`SheetService` (`src/services/sheet/service.ts`) gains `held(): { complete: boolean; records: ReadonlyMap<string, string | null> }` and `onInventory(listener)`: every record it holds or its last scan listed (a record its file watch read between two scans is held from that read on), with the stamp its last read of that record was made against (null: listed and never read to a verdict), and whether its last scan's listing of the root succeeded; the listener is called after its first scan and after any scan that changes `complete` or the set of records. `SheetWaiting.ids` and `live` are `waitingIds` and `liveIds` of `service.verified(session)`, null where it holds no verified model. A stand-in for the service carries `held`, `onInventory` and `readVerified` (the parent's X5 names what a stand-in must carry; the last section proposes the sentence).

**What is kept**, `sheet-counted.json` in the endpoint's state directory (`src/endpoint/state/store.ts`, read at `EndpointState.open`, moved at unenrolment with `notified.json`):

    { v: 1, sheets: { [engine session id]: { listing: string | null, told: number, sum: number, ids: string[], stamp: string } }, retry: SheetRetry | null }

Every field is what the hub is known to hold, and moves only at a confirmation (V16), or at a disposition that tells nothing (below). `listing`: the listing id `told` is held under (null: never told). `told`: the sheet's part of the number the hub holds for that listing. `sum`: the whole number of that listing's last confirmed frame (V17). `ids`: the counted questions, each kept while it is live. `stamp`: the record's stamp as of what `told` and `ids` say (V18). `retry`: the watch's (V18). Absent or unparsable: nothing kept. One atomic write by the store, as its other files. An entry is kept for every record a scan listed and the notifier disposed of, also one with nothing waiting and nothing told (its `ids` empty, its `told` zero): the stamp is what tells the watch that record has been looked at, so without it every old record on disk would be a difference at every pass. The file so grows with the records on disk, about a hundred bytes each, and an entry goes when its record is gone.

**The notifier's parts** (`src/endpoint/notify.ts`). Per listing id the notifier holds two parts: `requests` (what `pendingSet`, `requestMessage`, `laneBSet` and `laneBCount` set today, each changing this part alone) and `sheet`. The number is their sum. Of each sheet (by engine session id) it holds three things, and no path may fold two of them into one:

| | what it is | where it lives |
|---|---|---|
| *observed* | the listing id the resolver gave in this process, the waiting ids, the live ids, the record's stamp, as the source last said them; unknown until it has | memory |
| *in flight* | what the last frame sent for it on the current connection said (its listing id, its part, the ids it carried, the stamp, the frame's number) | memory; dropped when the connection ends |
| *confirmed* | what the hub is known to hold of it: the listing id, the part, the counted ids, the stamp, and that listing's whole number | `sheet-counted.json` |

The sheet's part in a sum is the observed one where the sheet was placed in this process, else the confirmed one, carried unchanged (V17). New methods:

    /** A sheet as the source reads it now, under the listing id the resolver gave in this process (null: it places nowhere). `ids` null: unknown (V20), the stamp alone is taken. */
    sheet(session: string, listing: string | null, ids: readonly string[] | null, live: readonly string[] | null, stamp: string | null): void;
    /** A sheet whose record is gone. */
    sheetGone(session: string): void;
    /** A whole set was taken from a scan that listed the root: every kept sheet `listed` does not name is gone; with nothing kept, what stands now is the baseline. Never called for a scan that was not complete. */
    sheetSet(listed: ReadonlySet<string>): void;
    /** The hub link's word that the hub's relay has every frame numbered up to `upTo` on this connection (V16). */
    confirmed(upTo: number): void;
    /** For the watch: per engine session, the stamp of what this process has observed and disposed of (placed, placed nowhere, unreadable), else the stamp confirmed on disk; null with nothing kept and nothing observed. So a question observed and not yet told (no connection) is not a difference that loads the spine again in this process, and is one for the next process. */
    sheetStamps(): ReadonlyMap<string, string> | null;
    /** The listing id confirmed for an engine session with a part above zero, for the hold of V21; null otherwise. */
    sheetListing(session: string): string | null;

`NotifyContext.send` answers the frame's number on its connection in place of `true` (false as today); `HubLink` numbers the frames it sends, remembers with each heartbeat the number of the last frame before it, and on each heartbeat's answer (they are answered in order) reports the oldest outstanding one's number, which `endpoint.ts` hands to `confirmed`.

The tell, for one listing id (`#tell`, called where it is called today, and by the methods above):

| | |
|---|---|
| goes only when | the listing is listed now and a connection is welcomed (as today); and one of: the sum is not the number last sent for it (told, as today); a sheet placed in this process holds a waiting id that is neither counted nor in flight; the listing is marked to be told again (below) |
| kind | `waiting` where the requests' part is above the requests' part told, or such an id exists; else `settled` |
| carries | the sum |
| on a frame sent | the requests' part told and `notified.json` move, as today. For each sheet in the sum that was placed in this process: its *in flight* is what this frame said. `sheet-counted.json` does not move |
| on `confirmed(upTo)` | each sheet whose frame in flight is numbered at or below `upTo`: its *confirmed* becomes that frame's listing id, part and stamp; its counted ids become the ids counted before and the ids that frame carried, less any that are no longer live; the listing's whole number is that frame's sum; nothing is in flight for it. A listing with a sheet entry whose last frame carried no sheet change has its whole number updated the same way. The file is written once |
| on `welcome()` | whatever is still in flight was sent on a connection that ended: it is dropped, and each of its listings is marked to be told again. Then the tells, as today |
| on a frame not sent | nothing moves; it is tried at the next welcome and at `listed`, as today |

With no sheet anywhere this is today's rule exactly (`waiting` on a rise of the number, `settled` otherwise, nothing for an unchanged number), which the existing suites hold unedited.

| event | what the notifier does |
|---|---|
| made, or `restore()` | reads both files. Per sheet: its *confirmed*. Per listing: the number told from `notified.json`; where a sheet's entry names it, the requests' part told is that number less the sheet's confirmed part, never below zero; and where that entry's whole number is not `notified.json`'s (a frame was sent and never confirmed, V17), the listing is marked to be told again, which waits for its requests' source to have restated in this process |
| `sheet(session, listing, ids, live, stamp)` | the *observed* is taken. A listing id that is not the confirmed one: the old listing's sum is told without this sheet's part (`settled`), and the new listing's with it; the counted ids are the sheet's and stay, so a move pushes nothing. `listing` null: nothing of it enters a sum, and where nothing is told for it its stamp is confirmed at once (a disposition that tells nothing: the file is written). Then the tell |
| `sheet(…)` with `ids` unknown (the seam's null) | the observed stamp alone is taken, and confirmed at once where it is not null (V20: a record that cannot be read is a disposition; one listed and never read is not, and keeps the watch's difference); the part and the counted ids stand |
| `sheet(…)` that leaves the sum as sent and adds no id | nothing is sent; the stamp is confirmed at once and the file written |
| `sheetGone`, and each sheet a `sheetSet` leaves out | its part is zero in the sum; the tell (`settled`); its entry is dropped when that is confirmed (at once where nothing was told for it) |
| `sheetSet` with nothing kept | every live id of every sheet observed so far is counted as it stands (the baseline: no id is new) and every stamp confirmed, the file is written, then the tell for each (`settled` where the number moved) |
| `withdrawn(listing)` | as today (`settled 0`); the sheet's confirmed part becomes zero and its counted ids stay, so a session listed again restates its number without a push |
| `forget(listing)` | as today for the requests' part; a sheet's entry stays until its record is gone |
| a `wrote` | carries the sum as today; it moves nothing of a sheet and counts no id (the tell always runs before a flush, as today) |

**The sheet source**, `src/endpoint/sheet-count.ts`, made by `endpoint.ts` only while `sheetCardsOffered()`, started after the notifier's second `restore()`:

| it hears | it does |
|---|---|
| started | `services.sheets.watch(() => notifier.sheetStamps(), <the kept retry>)`; `onInventory`; if `sheets.all()` is already readable, a whole set now |
| an inventory, or a whole set | for each record of `sheets.all().records`: its listing id (below), then `notifier.sheet(…)`; then, only where `complete` is true, `notifier.sheetSet(<every session listed>)` |
| `sheet.changed { session, summary }` (the machine's event) | `summary` null: `notifier.sheetGone(session)`; else `sheets.of(session)`, its listing id, `notifier.sheet(…)` |
| `session.changed`, `session.removed`, a record's change (`records.onChange`) | places again every sheet it holds whose listing id may have moved or that was held with none |
| a sheet whose listing id is "not now" | it is placed again on a backoff of the source's own (`Deferral`), for as long as the spine stays loaded; `notifier.sheet` is not called for it, so its stamp is not taken and the watch still holds its difference (V18) |
| stopped | stops the watch |

The listing id of an engine session: the bindings not ready, or the binding's read throwing, is "not now" (the sheet keeps what it had and is placed again later); else `sheetPlacement(session, bindings.of(session), records)`: null is no listing; lane A is the session id; lane B is the placement's app session id, and where `Members` holds that engine session's member unjoined it is joined to that app session first (`joinPlaced`, V21). The source asks nothing of the machine by dispatch, so it never makes a load one that may wake an engine host.

**The watch**, `src/mawsd/sheet-watch.ts`:

    export const SHEET_WATCH_POLL_MS = 60_000;
    export function watchSheets(deps: { home: Promise<string | null>; kept: () => ReadonlyMap<string, string> | null; loaded: () => boolean; load: () => void; watch?: typeof watchTree; pollMs?: number; log(line: string): void }): () => void;

`home` is the sminos home as the page server finds it; `loaded` is the spine's state being `loaded` or `loading`; `load` is `spine.ensure('event')`, its refusal logged and swallowed. A pass (at start, at each file event after the service's own debounce, and every `pollMs`): while `loaded()`, nothing; else it lists the records by the service's own rule (the one listing function and the one stamp function, exported from `src/services/sheet/` for both), stats `state.json` and `inbox.jsonl` of each, and compares with `kept()`: a record whose stamp is not the kept one, a record with none kept, a kept one that is gone. Any difference calls `load()`: at once the first time that set of differences is seen (`retry` holds a digest of it), and while the same set stands, again only once `retry.at + min(60 s × 2^tries, 10 min)` has passed on the clock, each ask written to `retry` before it is made; a pass that finds no difference clears it (V18). Because `retry` is on disk, a daemon started again after a release does not ask at once for a difference it already asked for. `kept()` null is a difference of its own (V19). It opens no record file.

**The join and the hold** (`src/endpoint/rl10/members.ts`, V21). `Members` gains `joinPlaced(engineSession, appSessionId)`: called by the sheet source with the resolver's placement, the spine loaded, it joins a held, unjoined lane B member to that app session as a live row would (`#joinTo`, its handed-off mark, its report), and does nothing for a member already joined or gone. `MembersContext` gains `keptListing?(engineSession): string | null` (the notifier's `sheetListing`), asked only in `restated()`: a listing id it answers for a held, unjoined lane B member that this restatement restated is taken out of what `restated` withdraws, only where `Listings` says the stored listing under that id is what it would sign for this member's frame as to its owners and its project, and that the member qualifies for a listing now (not private, its project relayed); `Listings` gains that one question, which signs nothing. The hold signs nothing, reports nothing and dispatches nothing. `Members` gains `releaseKept(engineSession)`, called by the sheet source when the sheet is found gone, with nothing waiting, or placed under another listing id: a listing still held for it, with no member joined under it, is withdrawn as `restated` would have withdrawn it. A live row or a spawn that joins any member under a held listing id ends the hold by reporting that member's listing, as today.

### §Q6 · The page (M5)

`apps/desk-web/src/cards/`:

- `client.ts`: `cardsIdentity` lists `capabilities: ['rl2.sheet-cards']`. `subscribeCards` hands a snapshot whose body has a `sheet` field to the sheet's listener and never to the card guards; every other body goes as today. A channel whose endpoint did not list `rl2.sheet-cards` (`channel.peer.capabilities`) has no sheet: the page sends it no sheet call, act or query. The page gains three messages it sends: a `call` of `sheet.body`, an `act` of `sheet.put`, a `query` with `executor: 'machine'`; `client.test.ts`'s pinned set gains exactly these.
- `sheet-part.ts`: holds a subscription's pages through `takePage`, makes the model with `modelOfView(whole, { sent: knownSent(…), closed: {} })`, and answers the components `{ model, tooLarge, unreadable, unavailable, session }`, `session` being the page's `session` (the engine session id a put names). A subscription that ends drops the model; the memory stays in storage. What became of this surface's own acts, with no lookup to ask (the components settle an act only from the model's `sent`, `reconcile`), has two sources, and only the first is ever given as a verdict:

  1. *The door's word.* The verdict the door or the query gave a key (`sentOfPut`), kept in the memory's storage until `reconcile` has retired the act: `knownSent` answers these, and they are the model's `known.sent`. A `queued` word is kept too, as "this key was queued", beside the keys the page saw queued in a whole view.
  2. *What the view no longer holds.* For a key that was queued (by either sign) and that a whole view no longer holds among its queued lines, no verdict is claimed: the parent's §4.2 leaves more than one history possible (an answer on a question still open may have been refused as stale, or taken back from another surface before the question was rewritten). The page settles it by what is true in every one of them, as a change to the memory it keeps, handed over as the components hand theirs (`onMemory`'s form):

  | the act | the view now | what the page does |
  |---|---|---|
  | an answer or a dismissal | its question open (at any revision), not hidden | it was not applied: the act leaves the memory, an answer's draft is put back where the card holds none (at the revision it was written against, so a rewritten card shows it as carried), and one note stands, "Your answer to <id> was not applied." (a dismissal: "<id> was not dismissed.") |
  | an answer or a dismissal | its question neither open nor hidden | the act leaves the memory with no note (it was applied, or the question closed another way; a pending outcome's card shows a receipt) |
  | a retraction | any | the act leaves the memory with no note; what it took back, or failed to, shows on the question's own card |

- `sheet-host.ts`: `deskSheetHost(deps): SheetHost`, `by: 'desk'`; `newKey` is `desk-` and 26 base32 characters; no `saveImage`, no `openFile`; `openLink` opens a new browsing context with `noopener`; `body` is the sealed call, parsed with `RemoteSheetBodySchema`, a refusal drawn as `gone`; `send` is below.
- `sheet-memory.ts`: the surface's memory in `localStorage`, modelled on `apps/sheet-page/src/memory.ts` (its entries, its sweep, the same objects restored on a read, the components' `onMemory` contract), under the prefix `desk.sheet.<member>.<device id>.<machine ref>.<engine session>.`. Its Send entry is `{ at, opId, opCreated, lines, bound, state, note }`, written before the act leaves and removed when the memory's `sending` no longer holds those lines (V23), never by an outcome alone. Beside it: each key's verdict (`verdict.<key>`) and each key last seen queued (`queued.<key>`), for `knownSent`. `forgetSheets()` removes every key under `desk.sheet.`; `sweepSheets(member, deviceId)` removes every key under another member or another device id. `DeviceController.forget` calls the first; `startDevice` calls the second before anything is drawn.
- `start.ts`: `startDevice(me)` starts the device's part only where the record's member is `me.member` (V23a). Otherwise it removes every `desk.sheet.` key at once (`forgetSheets`), opens no channel, no watch and no board, and makes the controller for the Device panel alone, which draws **"This browser is paired as another person. Forget that pairing to use it as you."** with the panel's own Forget; after Forget the browser holds no device and pairs as today.

`send(session, lines)`:

1. The bound: for a held Send being sent again (its lines' keys are a stored Send's), the stored `bound`; else, from the model the part holds now, one entry per answer and dismissal line, with `questionDigest` of the question as held. A line whose question the part does not hold whole (a stub, or absent) fails the Send before anything leaves, `why: 'refused'`.
2. The stored Send is written (a new `opId` and `opCreated` for every act).
3. The act is sealed (`seal`, `answers.ts`: the assertion over the action's digest) with args `{ session, lines, bound }`, no `context`, no `requestDigest`, and sent.
4. The outcome, as a `SheetPutResult`:

| what came back | the result |
|---|---|
| the passkey was cancelled or failed, before anything left | `{ ok: false, why: 'refused', message: 'The passkey was not confirmed.' }` |
| `ack refused` (`class`, `step-up`, `read-only`, `state-too-old`, `malformed`, `removed`) (every message in this table is the reason alone: the components draw their own "Not sent." above it, as C6.2's host does) | `{ ok: false, why: 'refused', message: <one sentence per reason, in the page's words file> }` |
| `ack refused`, `unavailable` | `{ ok: false, why: 'failed', message: … }`: held to be sent again |
| `done` with the door's result | that result, whatever it says (`ok`, or the door's own `refused`, `no-sheet`, `unavailable`, `busy`, `failed`); for `ok`, each entry's verdict is stored by its key |
| `done` with `{ state: 'unknown', … }`, no `ack` within `ACK_MS`, no `done` within `SHEET_DONE_MS` (40 s: the machine's 25 s and a margin), or the channel closed | the query, below |

The query (`{ t: 'query', opId, opCreated, executor: 'machine' }`, on the channel as it is or as it opens again), asked every 2 s for at most `SHEET_QUERY_MS` (60 s): `done` is the row above; `refused` is `why: 'refused'`; `not-received` and `expired` are `why: 'failed'` (the act will never run: the same lines go again as a new act); `in-progress` and `unavailable` are asked again; the bound passed is `why: 'failed'`. The stored Send is not this table's to remove: it goes when the components release the hold (`settle` releases on `ok` and on `refused`, `no-sheet` and `unavailable`, and holds on anything else), so a result that holds the lines keeps their bound with them. After a reload, a stored Send found in the memory is settled the same way before the sheet offers "Send again": the page prepares the attempt with the query as its call, so the components see a Send in the air and not a lost one.

`apps/desk-web/src/views/cards/ChannelCards.tsx` draws, under the session's request cards, the session's sheet: `SessionSheet` with the part's model, the stored memory, the host, `tooLarge`, and `unavailable` set to V24's sentence while the part says so or the door is unavailable; an unreadable part draws the components' sentence in its place. With no request card and a sheet that holds something, "Nothing waits in this session." is not drawn. `src/shell/layout.ts` gains the route of V24, and `App.tsx` its view (the session's cards, or the not-on-your-cards page). `src/styles/app.css` names `src/renderer/src/sheet` as a class source.

### §Q7 · What each peer sees (M2, M3, M5)

| peer | what it sees |
|---|---|
| today's page, against this endpoint | one more name in `h2`, which it does not read. Its `cards` subscriptions carry today's bodies and nothing else; a stopped MAWS-run session's ends `unavailable` as today. A session whose only waiting items are sheet questions has a row on its board and "Nothing waits in this session." when opened, until the page reloads into the new build: the composite's stated limit, logged in `docs/tech-debt-tracker.md` and not built around |
| the new page, against an endpoint without `rl2.sheet-cards` (an older build, a build with C6.1 alone, or the name withheld) | it sends nothing of the sheet; its cards, answers and notifications are today's |
| a native device of any build | nothing: it lists no `rl2.sheet-cards`, the rows it reaches are C6.1's, and its verdicts are judged at its ranks as before |
| a member who does not own a listed session | the one number for that session, which now includes its sheet's waiting questions; no new frame, no new field |
| the hub | `notify` frames in today's shape; `settled` may now carry a number above the one before it; no text, no question id, no body |

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves. "Both kinds" means a terminal session and a MAWS-run session; "each state" means running and stopped.

| clause | what it says | proven in |
|---|---|---|
| B1 | a member's own session's sheet is read on the `cards` subscription, for both kinds in each state, a stopped MAWS-run session with no other item included | M2 (the endpoint), M5 (the page) |
| B2 | it is answered, dismissed and taken back, each act under exactly one assertion; a lone Dismiss and a lone Take back are each one act at once | M2 (the act and its assertion), M5 (the gesture count in a driven browser) |
| B3 | a stopped MAWS-run session's answer is queued, and delivered after it resumes | M2 and M5 (queued, at the stand-in door); M7 (delivered, live, after the parent's C5) |
| B4 | another member's session is refused; the view by name, its lookups, `sheet.list`, `sheet.upload` and the feeds are refused to the class | M2, M4 |
| B5 | a body is refused for an upload, for an answer's text file and for a closed question's reference | M1 (the machine side), M2 (over the channel) |
| B6 | a long answer accepted from another surface is absent from the phone's part beyond its receipt | M1 (the cut), M2 (over the channel) |
| B7 | a sheet of two pages arrives whole on the subscription | M2, M5 |
| B8 | the fate of a Send whose acknowledgement was lost is read by the act's query after a reload | M2 (the query), M5 (the page) |
| B9 | a valid assertion does not carry a line that does not match: an answer or a dismissal for a question rewritten since, or replaced under the same id, is refused; a retraction of a key the record does not hold is refused; one bad line refuses a batch; a line whose key the record knows is answered with its fate | M1 (the check), M2 (under a real assertion) |
| B10 | a Send resent after a reload carries the same keys; a second member in the same browser is shown none of the first's drafts or Sends | M5 |
| B11 | the count is the sum of a session's sources: a permission waiting beside sheet questions is neither hidden nor cleared by the other, in either order after a restart | M3 |
| B12 | a question added while another is answered pushes once; today's permission pushes unchanged; a restart restates the count without a push | M3 |
| B13 | a question asked in a terminal session while the spine is released and no channel is open is counted and pushed once, and is not pushed again at the endpoint's next start | M3 |
| B14 | the member who does not own a session receives no frame from this unit beyond the count they receive today | M3 (the hub's frames), M4 |
| B15 | a reference's body carries a marker that is absent from what the hub stores and logs, and is not requested until the reference is opened | M4 (the hub), M5 (not requested) |
| B16 | with the setting off, also for a session that already has a sheet, and with an older phone page, an older endpoint and an endpoint that has C6.1 alone: today's question and permission cards draw, answer and notify as before; the older page shows the stated limit and a reload shows the sheet | M2 and M3 (the endpoint's halves), M5 (the page's) |
| B17 | nothing a `web-cards` caller can observe depends on a sheet of a session its member does not own (the composite's acceptance 5, over every path) | M4 |
| B18 | live, on a Mac with the hub and a driven browser, for a terminal session and a MAWS-run session: the answer's time over the relay, measured against the phone's timeouts | M7 (the MAWS-run half after the parent's C5) |
| B19 | the built screens on a real phone, put to the owner, with the gesture per act | M6 |

## Plan of Work

Seven milestones. M1 changes nothing a remote caller can reach. M2 opens the endpoint to the class. M3 adds the count and the push. M4 walks what M2 and M3 opened and fixes what it finds. M5 is the page. M6 is the owner's look. M7 is the live run and the acceptance. Nothing but M7's MAWS-run step waits on the parent's C5: every suite seeds a MAWS-run session's record itself, as C6.1's do.

### M1 — The binding, the phone's part and the machine side

**At its end.** The spine answers the phone's cut of a session's view and one reference's body where its question is open; a put that arrives under a `web-cards` claim is admitted line by line against the record and stamped `desk`, or refused whole before the door; the digest, the cut and the waiting ids exist once, in `src/shared/sheet/`. No offer row and no class rule changed, so no remote caller reaches any of it: a `web-cards` put is still refused `class` at the endpoint.

**Touches.** Before anything: merge `origin/master` (one merge commit; it brings C6.1's live rig). New: `src/shared/sheet/bind.ts`, `cards.ts` and their tests. Changed: `src/shared/ipc/schema/sheet.ts`, `names/sheet.ts`, `grades/sheet.ts`, `src/shared/ipc/names.ts` (the main-only set), `wire.ts` and the three pinned files, and the pins C6.1's M1 "As built" lists; `src/services/sheet/remote.ts` and its test; `src/services/sheet/service.ts` (`registerSheet`'s put handler; `readVerified`) and every stand-in of `SheetService`; `src/endpoint/by-effect.ts` only if a by-effect name is added (none is: both new commands are `internal`).

**Interfaces.** Exposes §Q1 and §Q2. Consumes C6.1's `viewItems`, `cutPages`, `viewPage`, `byOf`, `HandlerOp.clientClass`.

**Decisions.**

- The digest's test vectors are written out in the test: three questions (the least, one with every optional field, one whose strings need JSON escaping and hold characters outside the BMP) with their canonical JSON and their digest as literals, so a change to `boundQuestion` or to the canonical form fails a test that names it. The same vectors are imported by desk-web's test in M5.
- "Replaced under the same id" is built as a record removed and written again with a question of the same id and revision and other wording: the digest differs, the check refuses.
- `admitPut` reads the model once per act. The check is before the door and not under its lock (the composite's §6 says why that is enough); no test asserts an atomicity the design does not claim.
- A local caller and a native claim never run `checkBound`; a test holds that `admitPut` reads nothing for them.

**Does not touch.** `src/endpoint/` (but see Touches); `apps/`; `src/main/`; the components; `src/shared/sheet/model.ts`, `read.ts`, `view.ts`.

**Proves.** B5 and B9 at the machine side, B6 at the cut. Its tests also pin:

- `boundQuestion`: `queued`, `handle` and a reference's `changed` moving leave the digest the same; a change to each listed field moves it; an option's absent `description` and an empty one differ; two references with the same bytes and another path, or other lines, give other digests.
- `checkBound`, each row of §Q1's table: admitted; refused for a revision behind, a digest off, a question hidden by a queued dismissal, a question closed, a bound entry missing, two entries for one key, an entry naming no line, an answer line with an image; a retraction of a queued answer admitted, of a key with a verdict refused, of an unknown key refused, of a queued retraction refused; a line whose key has a verdict admitted beside one bad line still refuses the act; a null model refuses.
- The put's handler under a `web-cards` claim: an admitted act reaches the stand-in door with every line stamped `desk` whatever it said and without `bound`; a refused one leaves the inbox unchanged and answers `BOUND_REFUSED`; a native claim with a `bound` that would fail is admitted and stamped `maws`.
- `cardsOutcome`: an answer of 20,000 characters and no pick carries at most the receipt's length; one with picks carries no text; `images` empty; no `textFile`; `OutcomeCard` draws the same text for the mapped and the original outcome; `SheetOutcomeSchema` takes the mapped outcome.
- `cardsPage`: equal to `viewPage` for a model with nothing pending; a record whose pending outcomes hold forty answers of 20,000 characters is one page here and several in the view; an unreadable record answers `unreadable: true` and the `exists: false` page; its door follows C6.1's N23 (neutral where nothing is answerable).
- `cardsBody`: a reference of an open question is served; a hash that is only a closed question's reference, an unknown hash, and any hash on a session with no sheet answer `{ allowed: false }` and the reference's file is not opened (the test's file system records opens).
- `waitingIds`: its length is the summary's `open` for every record of the pinned set; a question with a queued answer and a hidden one are left out. `liveIds` holds both of those. `sentOfPut`: each state of `SheetPutEntrySchema` gives an entry `SheetSentSchema` takes, `queued` gives null, and `reconcile` retires an act from it.
- A read that cannot verify (the record's two files made unpairable for every attempt, a model verified before): `readVerified` answers `fresh: false` while `read` answers the earlier model; a `web-cards` put is then `busy` with the door not run; `cardsBody` fails and opens no file.
- The wire: `classifyWireChange` between master's manifest and the regenerated one reports additions only; `sheet.cards` and `sheet.cardsBody` are refused to a client on the bus's client path and served on its main path (as `sheet.session` is).

**Nothing in use changes, shown by:** every existing suite of `src/services/sheet/`, `src/shared/sheet/` and `test/endpoint/` passing unedited but `remote.test.ts`'s case that a `web-cards` claim is refused outright, which becomes "refused without a bound"; `e2e:sheet-page` and `e2e:transcript` green.

**Gate.** Class 1a, `e2e:sheet-page`, `e2e:transcript`, `e2e:cross-build`.

**As built** (`7127f6e77`).

- `SheetBoundSchema`, `SheetBound` and `SHEET_BOUND_MAX` live in `src/shared/sheet/bound.ts`, re-exported by `bind.ts`: the wire's schema module imports the bound's schema and the local page imports that module, so a schema in `bind.ts` would pull `org-protocol` into the local page (its tsconfig refuses its imports, and its bundle would grow). Import the digest from `bind.ts`, the schema from either.
- `questionDigest` hashes org-protocol's `utf8(canonicalize(…))`. A question `canonicalize` refuses (a lone surrogate) matches no bound: `checkBound` refuses, it does not throw. A bound entry for a retraction line refuses the act; one for an answer or dismissal whose key the record already knows is accepted, so a resend carrying its first bound passes (V23). "Names an image" is `images.length > 0`.
- `sentOfPut` answers null for any door entry `SheetSentSchema` does not take, as well as for `queued`.
- `readVerified` answers what a read begun after the call verified (`readOnce` and `refresh` return their verdict); no record, no home and a non-session name are `{ fresh: true, model: null }`; a stopped service is `fresh: false`. It does not start the door's location; `read` does.
- `cardsPage` and `viewPage` are one `pageOf` with the items' maker as argument. `unreadable` is `!page.exists && service.summary(session)?.unreadable === true`: `SheetService` gains `summary(session): SheetSummary | null`, the entry it already holds for that session, reading nothing and looking at no other record (the M1 review: a `list()` there made an owned session's page cost work that grows with sheets its caller does not own). A stand-in carries `summary` too. Every new phone line, a retraction's included, is refused where it names an image.
- `sheet.cardsBody` **throws** on a read that is not fresh ("The sheet is being written: its references cannot be checked now."), so the endpoint's failed-machine-read path (`unavailable`) applies; it answers `{ allowed: false }` only for a null model or a hash outside `cardsReferences`.
- `WIRE_MINOR` 67 → 68, held there for the branch (the dispatcher's ruling): the parent's C5 takes 68 on master first, and the landing's merge of master takes the next number free above master's, re-splicing `wire-manifest.json` and `routes.json` then; the pull request names the final number. `wire-fingerprint.json` did not move (it covers engine-host commands only); `address-paths.json`, `coverage.test.ts` and the cross-build samples needed no change. Pins that did: `wire-manifest.json`, `routes.json`, `spine-lists.ts`, the sheet command counts in `schema/sheet.test.ts` and `test/lane-b/offer-coverage.test.ts` (8 → 10). Tests edited beyond "Nothing in use changes": `remote.test.ts`' `admitPut` unit case (its signature), the stand-in in `src/mawsd/sheet-page/sheets.test.ts` (`readVerified`).
- The three digest vectors are in `test/support/sheet-bind-vectors.ts` (M5 imports them).

### M2 — The endpoint opens the sheet to the phone's class

**At its end.** A `web-cards` test device with a virtual passkey, on a sealed channel, holds a `cards` subscription of a session its member owns and is sent that session's part, whole, at the start and at each change; fetches the body of an open question's reference; puts lines under an assertion and reads the put's fate again by query; for a terminal session and for a MAWS-run session, running or stopped. Anything short of ownership is `class`. The endpoint lists `rl2.sheet-cards`.

**Touches.** `src/endpoint/authorize.ts`, `sheet-standing.ts`, `calls.ts`, `actions.ts`, `queries.ts`, `subscriptions.ts` (`onCleared`; the part's opening and closing), `plane-b.ts` (V13), `capabilities.ts`, `endpoint.ts` (the predicates, the events routed to the part, the class's sets while withheld); `apps/org-protocol/src/channel.ts` (the minor) and the pins that hold the capability list or the minor. New: `src/endpoint/sheet-cards.ts`; `test/endpoint/sheet-class.test.ts` (the rows, the act, the query, over the channel), `test/endpoint/sheet-cards.test.ts` (the part, on a channel stand-in and over a sealed channel). Edited: `test/endpoint/sheet-rows.test.ts` and `sheet-feed.test.ts` (their cases "the phone's device is `class` for each of the five names and for a query" lose `sheet.body`, `sheet.put` and the query, which move to the new suite with their new answers; the other names stay); `test/endpoint/sheet-world.ts` (a `web-cards` device with a passkey in the org state and an authenticator for it: `apps/org-protocol/test-support/authenticator.ts`); `test/support/sheet-device.ts` (a `cards` subscription's part read through `takePage`; an act sealed with an assertion; and an answer to the endpoint's pings, which it lacks today, so a channel a case holds idle past about 15 s is not closed under it).

**Interfaces.** Exposes §Q3 and §Q4. Consumes §Q1, §Q2, and C6.1's `prepareSheetStanding`, `judgedOnce`, `Deferral`, `standsAtTake`.

**Decisions.**

- The first tests written are three that fail on this branch: a `web-cards` owner's `sheet.put` under an assertion is `ack accepted` (today `class`); the same device's query of it answers the door's result (today `class`); a `cards` subscription of a stopped MAWS-run session, the engine host answering that it holds no such session, stays open and carries the part (today `ended unavailable`).
- The two kinds and the two states are one parameterised block, as in C6.1's suites. "Stopped", for a terminal session: sminos's member in state `stopped`, no bridge (`launch` null). For a MAWS-run session: the index holds its record, sminos's record names its owner, the fake engine host answers `session.status` for it as an unknown session.
- Where a rule could be written per path, it is written once: `classFloor` and `lostAs` are the only places that know the class's floor and its word. A reviewer checks this by search: no `'class'` literal is added to `calls.ts`, `actions.ts` or `queries.ts` outside a call of `lostAs`, but for V4's two (`of` not a `ref`; `allowed: false`).
- A hand-over is shown as C6.1 shows one: by holding the last thing it waits on and moving the world before letting go.
- The assertion is real: the suite's authenticator signs the action's digest, the endpoint verifies it against the passkey in the org state, and the counter rises. A case with a valid assertion over one action and other args is `step-up` (the assertion is over the action's digest, which covers `bound` and `lines`).
- The part's tests on a stand-in follow `attention-feed.test.ts`' way (the machine, the bindings, the ranks, the credit and the window in the test's hands); what a reviewer must not take from a stand-in runs over a sealed channel for both kinds.

**Does not touch.** `notify.ts`, `listings.ts`, `rl10/members.ts`, `src/mawsd/`; `apps/desk-web`, `apps/desk-hub`; `offers.ts`' rows; `stream-catchup.ts`; `src/main/`.

**Proves.** B1 at the endpoint, B2's act, B3 as queued, B4, B5 and B6 over the channel, B7, B8's query, B9 under an assertion, B16's endpoint half. Its tests also pin:

- V1, as a table the suite iterates: for each of `sheet.body` (a `ref`) and `sheet.put`, a `web-cards` caller who owns nothing, who views, who converses, who holds `approve` by a share (the highest grade a share gives: `manage` comes by ownership alone), and one who names a well-formed id that places nowhere, each hears `class`; the machine is asked `sheet.session` once and nothing else in each case, and the bindings are not read; an owner hears the result. With the bindings not ready every one of them, the owner included, hears `unavailable`. Apart from these, from the input alone and with the machine asked nothing: a session that is no session id is `malformed` (step 2, for every class).
- A machine in read-only policy: an owner's put is `read-only`; a member who converses and does not own hears `class`, not `read-only`.
- A refusal reached past the floor is judged again at ownership: with the admission's `sheet.session` held, the owner's record replaced by another member's, the read released: `class`.
- Ownership lost at each hand-over, the binding unchanged and then the binding moved with the shares unchanged: a body on its way (`class`, no body); a put at admission (`ack refused`, `class`, the door not run); a put while the door runs (`done` with `{ state: 'unknown', reason: 'class' }`, the inbox holding the lines once); a query whose second `sheet.session` is held (`refused`, `class`, no outcome).
- The query (V5): a `web-cards` owner reads its own put's result; another member's operation id, an operation on an engine session no record names now, and one whose session the member no longer owns are each `refused class`, and the machine was asked the same requests in the same order for all three.
- The body (V4): `of: { upload }` and `of: { text }` are `class` in step 3, for an owner and for anyone, and the machine is asked nothing, not `sheet.session` either; a `ref` of an open question's reference answers its bytes; a `ref` that is a closed question's alone is `class`; the fake services' record shows `sheet.cardsBody` and never `sheet.body` for a `web-cards` caller; a reference over the channel's bound answers `{ kind: 'too-large' }`.
- The act (B2, B9): one act of three answers is one assertion and one run of the stand-in door with three lines stamped `desk`; an act of one dismissal and an act of one retraction are each admitted alone; an act with one line whose question was rewritten since is refused whole with `BOUND_REFUSED` in its `done`, the door not run; the same lines sent again under a new operation id after the first applied are passed to the door with no bound check.
- The part: sent at the opening for an owner, with the engine session id; again when the sheet changes, and not again for an announcement that leaves its JSON the same; a sheet of two pages arrives as two snapshots the device's `takePage` joins; a newer cut queued while the first waits for credit replaces every page not begun; `clear()` by the plane queues the cut again; a part page waiting for credit whose session is unshared is not transmitted and the subscription is ended by its own access re-check (`removed`, as a `cards` subscription whose access is lost ends today), one whose binding moves is not transmitted and the subscription ends `behind`, and the subscription opened again is `class` for the one who lost the session; the bindings not ready at the opening send the `unavailable` state once and then the pages when they are ready, with `sheet.session` asked at each retry; an unreadable record says so. A binding read that throws for this session after the readiness held sends nothing, the `unavailable` state neither, and is deferred; the readiness itself failing sends the state. A read of the pages that fails: with the read held, then its failure's message held for credit, the session unshared or its binding moved, credit given: nothing is transmitted, and the subscription ends `removed` for the unshared session (its own access re-check) and `behind` for the moved binding (the same scene with the read succeeding ends the same way, and the two transcripts are equal).
- After a `/clear`: a lane B subscription placed on the old engine session is sent nothing of it once the binding moved, ends `behind`, and opened again carries the new engine session's sheet.
- A device that did not list `rl2.sheet-cards`: its `cards` subscription of a session with a sheet carries, message for message, what it carries with `rl2.sheet-cards` withheld at the endpoint; a stopped MAWS-run session's ends `unavailable`. With the name withheld: `sheet.body`, `sheet.put` and the query are `class`, and `h2` lacks the name. With `rl2.sheet` withheld: `h2` lacks both.
- Today's cards beside the part (B16): a question and a permission pending on a session that also has a sheet are answered by `sminos.answer` and `session.answer` as `grades.test.ts` answers them, and their card snapshots are the same with and without the part.

**Nothing in use changes, shown by:** every other suite of `test/endpoint/` passing with no case edited (the two files edited are named above); `e2e:remote`, `e2e:lane-a`, `e2e:desk-web` and `e2e:desk-web-hub` green (today's page against this endpoint).

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, `e2e:desk-web`, `e2e:desk-web-hub`, `e2e:cross-build`.

**As built** (`427ae23e9`..`b559d3324`).

- `SessionRanks.owns` is optional; a stand-in without it judges `'own'` false. The lane B `holds` verdict carries `appSessionId` (`sheet-target.test.ts`' pins moved with it).
- One flag, `AuthorizeContext.sheetCards` (set where `sheetCardsOffered()`), picks the class's sets (`WEB_CARDS_SHEET`, `QUERYABLE_BY_WEB_CARDS_SHEET`) or C6.1's. `sheetCardsOffered()` is false where either `rl2.sheet` or `rl2.sheet-cards` is withheld. `RL2_PROTOCOL.minor` 19 → 20 (`apps/org-protocol/test/messages.test.ts`' pin followed).
- For a `web-cards` sheet row, step 4 judges ownership (an unplaceable session reads `owners()` first and is `class`) and the grade step is skipped. `Calls#cardsBody`: a failed dispatch is `unavailable` (logged), `allowed: true` the body, anything else `class`. `Queries`: a native asker keeps C6.1's early member check; a `web-cards` asker is always placed (`askSheetSession`) and then compared.
- The part is `SheetCards` (`src/endpoint/sheet-cards.ts`), behind a `CardsParts` seam on `SubscriptionsContext.parts`: `Subscriptions` opens and closes it and tells it of access changes at the end of each `recheck`; `Endpoint` routes `sheet.changed`, `session.changed` and `session.removed` to it. It never holds the subscription: on `moved` it drops what waits and prepares again (the hold is the access re-check's). `Subscription` gained `onCleared` and `whenSubbed(run)`, so no part snapshot precedes `subbed`. An `unavailable` met at a re-check is queued as the state and retried, never an end.
- The door's state settling re-announces the sheet, so the part may send a second, identical cut shortly after the first; a test counting parts waits for the count to hold (the page's `takePage` takes it by key).
- V13 matches the engine host's answer for a session it holds no row for by its text, `{ code: 'internal', message: 'unknown session <id>' }` (there is no dedicated code); a change of wording falls back to today's `ended unavailable`. It relies on `SessionStreams` reopening the kept stream when a launch shows. **Side effect, accepted:** every lane B subscription is interest (`interest.ts`), which holds off the engine host's idle park (`DaemonClocks.interest`), so a phone with a stopped MAWS-run session's cards open keeps the engine host from parking while its channel lives, plus the 120 s window. The phone is a live viewer of that session and a resume needs the engine host; leaving it out of interest would change OX5's rule.
- `sheet-feed.test.ts` held no `web-cards` case and was not edited; only `sheet-rows.test.ts`' moved.
- From the task review's fix (`00c3189bb`, `36d16f610`): a third helper, `refusedAs(clientClass, verdict)`, beside `classFloor` and `lostAs`, reads a flag on the step's verdict, `{ is: 'unavailable', unread: true }` (a session's own binding that threw after readiness): `class` for the class, `unavailable` for a native device; every hand-over uses it. `QueriesContext.sheetCards` makes a withheld capability C6.1's query path exactly (no `sheet.session`). With it, a `web-cards` query of a sheet act is always placed and judged in `Authorizer.#query` before its member check, by one sequence: the placement's record (for an id placed nowhere, the lane A record the resolver read), then the owners. `Subscription.hold`/`unhold` take a holder (`'access'` by default, `'sheet'` for the part's `moved`); the stream waits while any holds. The part keeps one pending publication through the opening. Its read bound is `RESTARTS_MAX` (64), counting only reads that add nothing to the cut, so a long stable cut arrives. Plane B's stopped probe drops its answer once the stream was answered meanwhile, and matches `code === 'internal'` with the exact message for the requested id. A subscription's lane B placement reads `session.status`, so the stopped probe is an opening's third status read.
- Vitest's default timeout in this repository is 5 s: a case that waits longer fails first as a timeout.
- From the second and third rounds (`9121f8786`, `c9ccf1618`, `805350995`): the `sheet.session` handler asks readiness before the named lookup and marks only the named binding's failure, on the rejected dispatch, as `issues: { binding: 'unread' }` on an `internal` error (no wire change: `IpcErrorSchema.issues` is free-form). The endpoint asks `sheet.session` once in every case and nothing after it; an unmarked failure (readiness, transport, timeout) is `unavailable` for everyone; for the class a marked one goes through `refusedAs` and is then "placed nowhere" (step 4's `unknown`; `target: null` for a query), so an absent id, an unowned session and an unreadable binding make the same machine requests and the same record and owners reads (an absent id reads the lane A record of that id). A spine answer this build cannot parse counts as named, since the spine answered. Plane B's stopped probe is superseded by an opening counter bumped on the triggers `SessionStreams` opens on (a live `session.status`, attachment returning, a relink while events are available): a change to those triggers in `stream-catchup.ts` needs the same in `plane-b.ts`. Known and left (task review's Minor): the counter counts every status event, so after `SessionStreams`' restart cap a fallback can be cancelled with no opening to replace it.

### M3 — The count and the push, on a quiet machine and across a restart

**At its end.** The hub's number for a session is the sum of its requests and its sheet's waiting questions. A question the notifier has not counted pushes once, also when it was asked while the spine was released and no channel was open, and not again after a restart. A stopped MAWS-run session with waiting questions stays listed across a restart.

**Touches.** `src/endpoint/notify.ts`, `state/store.ts` and `state/unenroll.ts` (`sheet-counted.json`), `endpoint.ts` (the source's wiring, the join's context, the confirmation), `rl10/members.ts` (V21's additions), `listings.ts` (the hold's one question), `index.ts` (the seam's types); `src/mawsd/endpoint-seam.ts`, `sheet-seam.ts`, `daemon.ts` (the seam handed in); `src/services/sheet/service.ts` (`held`, `onInventory`), and the listing's and the stamp's functions exported for the watch; every stand-in of `SheetService`; `src/endpoint/hub-link.ts` (frames numbered; the hook for a heartbeat answered). New: `src/endpoint/sheet-count.ts`, `src/mawsd/sheet-watch.ts`, their tests; `test/endpoint/sheet-count.test.ts` (the notifier's parts, pure, as `records.test.ts`' `notify` block is); `test/endpoint/sheet-push.local.test.ts` (against desk-hub's Worker in Miniflare, named in `vitest.config.ts`' timing list beside `hub-link.local.test.ts`); `docs/tech-debt-tracker.md` (the stated limit of §Q7; the baseline; the window in which an ask can push twice, and a push the hub itself fails to dispatch, V16).

**Interfaces.** Exposes §Q5. Consumes `sheetCardsOffered` (M2), `waitingIds` (M1), C6.1's `sheetPlacement` and bindings.

**Decisions.**

- The first tests written are two that fail on this branch: on the real `Members`, with the engine host holding no row, a MAWS-run member's listing that `listings.json` holds is withdrawn at `restated` after a restart (it must stand, where `sheet-counted.json` keeps that listing id with a number above zero); and the notifier, told one sheet question answered and another added in one observation, sends nothing (it must send `waiting` with the same number).
- The notifier's table (§Q5) is tested as a table: each event against each state of a listing (never told; told with requests alone; with a sheet alone; with both; withdrawn; no connection), asserting the frames sent and both files, with "restart" as a new `Notifier` over the same files, in both orders of the first restatement.
- The quiet machine is proven twice. In `src/mawsd`, with `MawsdScene`: an enrolled daemon over a temporary sminos home, `MAWS_SPINE_QUIET_MS` short, no client and no channel; after `[spine] released`, a record is written to disk; the spine loads with the reason `event`, the engine host is not spawned, and the endpoint's hub link (spied) sends one `waiting` for the session, while `attention.snapshot` in that same load names the question's item among its silent ids (V15a: the push is the counted ids', not that mark's); the same scene under `MAWS_SPINE_REEXECUTE=1` (a second `MawsdScene` start over the same profile and home standing for the new process) sends nothing at its start and loads nothing. And with the file events deaf (an injected watch that never fires): the same, within one `pollMs`.
- The watch's retry is a test of its own, with nothing changing on disk after the question's write, no channel and no restart: a load that is refused (another process holds the spine's lock), then one that succeeds with the bindings not readable, then one where they read: the push goes after the third, and the asks are spaced by the backoff on the test's clock. With the bindings unreadable for good and the daemon started again after each release (a new watch over the same kept `retry`), the loads asked over an hour of the test's clock are at most the cap allows, and when the bindings read again the push goes. A record the service holds unreadable is a disposition: one load, its stamp taken, no second.
- The push is shown where a push can be seen: `sheet-push.local.test.ts` drives a real endpoint's notifier against the Miniflare hub and reads `pushes` (decrypted with `apps/desk-hub/test/support/push.ts`) and an app socket's `presence`.
- The idle floor is a measured bound: `e2e:daemon-idle-enrolled` is run once on a Mac lane on this milestone's head, to show that a pass every 60 s over the sminos home does not move it. A red there is this milestone's to fix (a longer period, or a pass that stats the record directories first), not a limit to log.

**Does not touch.** `apps/desk-hub` (no change at the hub); `apps/desk-web`; the rows and the part of M2; `watch-tree.ts`; the sheet service's own watch and poll.

**Proves.** B11, B12, B13, B14 at the hub's frames, B16's count half. Its tests also pin:

- With no sheet anywhere, every frame the notifier sends in `records.test.ts`' and `lane-b-notify.test.ts`' scenes is what it sends on master (those suites unedited).
- The sum, both orders (B11): a terminal session with one permission and two sheet questions tells 3. After a restart: sminos's set restated first (one request) leaves 3 told and sends nothing, and the sheet's set then sends nothing; the sheet first, the same; a restated set that leaves the session out tells `settled 2`, not 0 (also with the spine cold: the next bullet but two); a sheet's set with nothing waiting tells `settled 1`. The same for a MAWS-run session under its app session id.
- The push (B12): one observation that adds two questions is one `waiting`; a question answered while another arrives is one `waiting` with the number unchanged; an answer alone is `settled`; a permission raised beside a sheet is `waiting` as today; a restart whose first observation holds only counted ids sends no frame; one that holds a new id sends one `waiting`.
- No connection: a question observed while the hub link is down is told `waiting` at the next welcome, once, also where the endpoint was started again in between (the id was not yet counted on disk).
- The baseline (V19): with no `sheet-counted.json`, a load is asked at once; three sheets found waiting are told as `settled` with their numbers and no `waiting`; the file is then written; a question asked next is `waiting`.
- An unreadable record (V20): a counted question's sheet turning unreadable sends nothing and keeps its entry; readable again with the same question, nothing; with a new one, `waiting`.
- A sheet that places nowhere, and one whose binding cannot be read, tell nothing and are told once placed; a whole set taken while one session's binding read throws leaves that session's contribution standing.
- The listing id moving (a `/clear`): the old listing is told `settled` without the sheet's part, the new one `settled` with it, and no `waiting`.
- A private session, and one in a project the endpoint does not relay: no frame at all, with a sheet and without (the same frames reach the hub in both worlds).
- The hold and the join (V21), on the real `Members` with a dispatch that records every request: a stopped MAWS-run member with a kept listing id keeps its listing across a restart, and the machine was asked nothing for it (no `session.get`, no `session.list`), nothing was signed and no `notify` was sent; one with nothing kept is withdrawn as today, and is joined and listed when the source first places its sheet. The same stopped member restated private, restated with another owner, and restated in another project, each with no successor, no channel and no sheet write: its listing is withdrawn at `restated`, as today. After a `/clear` made while the endpoint was down, in both orders of restatement and with the two engine sessions owned by different members: the old engine session's kept listing id never makes a listing or a push for the old owners once any member is joined under that app session, and where the successor is private nothing of it reaches the hub; the hold ends when the source places the old sheet elsewhere or finds it gone (`releaseKept`).
- Take back (V16): a question pushed for, then answered while its session is stopped (queued: the number falls, `settled`), then taken back (it waits again: the number rises, `settled`, no `waiting`); the same for a dismissal taken back; the same with a restart between the answer and the take back.
- The hub's word (V16), with the hub link in the test's hands (frames numbered, heartbeats answered when the test says): an id is counted, and `sheet-counted.json` moves, only at `confirmed`; a second observation, a `listed` and a requests' restatement before the confirmation send no second `waiting` for an id in flight; a question observed after a heartbeat was sent and before its answer is not confirmed by that answer; with two heartbeats outstanding each answer confirms its own frames. A connection that ends with a frame in flight: the next welcome tells that listing again, `waiting` for what still waits and is not counted, and a number that had fallen is told again as `settled` though it equals the number last sent.
- A stop with a frame in flight, the spine cold, no channel and nothing changing on disk afterwards: the new process finds the kept stamp behind the disk and the two files apart; the watch loads; the question is told `waiting` once more (the stated window, asserted so that a later change to it is seen). The same for a `settled` in flight: the hub ends with the true number.
- The cold start, requests first (V17): one permission and two sheet questions confirmed, the spine cold and never loaded, sminos restating a set without the session: `settled 2`, carried, with no placement made and nothing read of the machine.
- An incomplete scan (V20): a scan whose listing of the root fails, and a home that cannot be found, settle nothing and drop no counted id; a record that is `busy` at a load's first scan keeps its contribution; each then recovers with no `waiting` for a counted question. A first listing that fails followed by a scan that succeeds and no longer lists a kept record: `onInventory` is called again and that sheet is settled then.
- Between two scans: a new record the service's file watch reads and announces before any scan lists it is counted and pushed from that announcement (`of` answers it), with the spine left loaded and no later event.
- With `rl2.sheet-cards` withheld: no source, no watch, no `sheet-counted.json` written, and the frames are master's.
- The hub (B14): an app socket of a member who does not own the session receives one `presence` frame for each `notify`, in today's shape, with the number and the kind, and no push; for a question answered while another arrives that is one frame with the number unchanged (V16a).

**Nothing in use changes, shown by:** `records.test.ts`, `lane-b-notify.test.ts`, `hub-link.local.test.ts`, `rl10/conversation.local.test.ts` and `src/mawsd`'s suites passing unedited (`members`' suites gain cases and lose none); `e2e:remote` and `e2e:lane-a` green.

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`, and `e2e:daemon-idle-enrolled` once on a Mac lane.

**As built** (`0fad5117c`..`2a75f87cc`).

- The seam reaches the endpoint as `EndpointExtras.sheets` beside `sheetBindings` (not `DaemonServices`, whose type must equal `EndpointServices`); `DaemonOptions.endpoint` may be a factory of the extras (a test seam). The watch's home is found lazily, once a watch starts.
- `SheetService.held()` is null before the first scan, so an empty set is never a baseline. `recordStamp` and `pruneSheetDirectory` are exported from `reader.ts` for the watch. An unparsable `state.json` is `unreadable` (a disposition with a stamp); a record whose two files do not pair is `busy` (no disposition).
- `sheet-counted.json`: `sheets: null` is "nothing kept", apart from `{}` (the watch writes `retry` before a baseline exists); a kept `stamp` may be null. Read leniently; moved aside at unenrolment.
- `HubLink` numbers frames over the link's whole life (a confirmation never matches an earlier connection's frame). `NotifyContext.send` answers `number | boolean`: a number for a numbered frame, `true` for one sent unnumbered (never confirmed, so it counts nothing), `false` for not sent; the existing suites' contexts stay unedited. In-flight frames are a queue per sheet and are dropped at the link's `ended` (new `notifier.ended()`), not at the welcome, since frames sent between the hub's welcome and the notifier's own belong to the new connection.
- A listing whose two files are apart at restore is held, and its requests' part is not told, until its requests' source has restated; then it is told even at an unchanged number. The baseline waits until every listed record was given to `sheet()`, and counts the live ids of sheets placed nowhere too. A stamp observed while frames are in flight is taken at the last flight's confirmation; one observed while a new id waits unsent is not taken, so the watch keeps the difference.
- The source starts with the hub link (`#ensureLink`, the endpoint listed in its org), not at a bare start. Its own retry clears its `Deferral` only when nothing is left deferred. `Listings.holds` compares owners in order.
- The watch's backoff counts tries from 1 (one minute, then 2, 4, 8, then every 10). A stop with a frame in flight is told again by the next process once the stopped one's kept backoff has run out (at most a minute here), not at once: V18 as written. A first sheet frame ever lost in a crash leaves no kept entry naming its listing, so it is not seen as "apart"; its ids are still uncounted and the next observation pushes again (the stated window).
- The hub stores `relay_pending` before any await in `notify`, and a Durable Object delivers a socket's messages in order, so confirming the oldest outstanding heartbeat's frames never over-confirms.
- `Members.#report` reads `session.get` for a member it reports, so "asked nothing of the machine" holds for the held member, not for a `/clear` successor's report.
- From the task review's two rounds (`e85080834`, `c70527185`, `dc9f899d2`): the per-sheet state is one module, `src/endpoint/sheet-tally.ts` (observed, in flight, confirmed; the baseline; the stamps for the watch; the hold hint), and its tests are split from the source's (`test/endpoint/sheet-source.test.ts`). A kept stamp advances only where the hub holds what the sheet's placement and part say, or that is confirmed: a baseline's waiver of ids is not a delivery, and a sheet the hub cannot hold (placed nowhere with questions waiting, private, or in a project not relayed) never has its stamp kept, so each new process loads the spine once for it on the watch's backoff (tracker). Both legs of a move are tracked until confirmed. After a restart with the files apart, the requests' part is the confirmed entry's `sum` less the sheets' part in it, and a cold `wrote` no longer stores the sum as the requests' part. A listing held by `restore` is told once its requests restate or a sheet of it is read in this process (after a `settled 0` the notifier knows neither its project nor its source; the kept stamp is behind the disk, so the watch's load brings the read). The source keeps, per process, the engine sessions placed nowhere and the pending joins: an entry goes once that sheet is placed or gone, or on a complete scan that no longer lists it; a pending join is retried only when that engine session's record moves, and only through the resolver (a cold spine asks `ensure('event')` and the inventory places it). A restart is covered by the first scan placing everything again, not by these sets (the dispatcher's ruling). A sheet known gone answers no hold, and `Members.restated` checks the hold again after its owners check. A first `settled 0` with nothing behind it on the sheet-only path is not sent (V16a). At unenrolment the source and its watch stop and the notifier reloads its state.
- `docs/tech-debt-tracker.md` holds this milestone's limits: §Q7's stated limit, the baseline, the twice-in-a-crash window and a push the hub fails to dispatch (V16), a sheet the hub cannot hold read again at each start, a move's old leg not told when that listing is briefly unpublishable or on an index-only move with a stop, a re-enrolment in the same process keeping the live request counts (as before this child), two sheets crossing listings, and a mixed listing's unconfirmed zero across a stop.

### M4 — The walk: every publication path the class can reach, against the floor

**At its end.** For every message the endpoint can hand a `web-cards` device, every refusal it can answer one, every frame it sends the hub and every push the hub makes of them, there is a named test showing that it does not depend on a sheet of a session the device's member does not own; the table under "The walk" below is filled; and what the walk found is fixed by rule (a class of path, never one path). C6.1 listed four such paths and its reviews found about a dozen more, so this milestone does not trust a list: it enumerates from the code, and it adds a suite that cannot be passed by a path nobody thought of.

**Touches.** New: `test/endpoint/sheet-class-walk.test.ts`, `test/endpoint/sheet-hub-walk.local.test.ts`. This document's "The walk" table. Whatever of `src/endpoint/`, `src/services/sheet/` and `src/mawsd/sheet-watch.ts` a finding needs.

**Interfaces.** Consumes everything of M1 to M3.

**Decisions.**

- **How the paths are enumerated**, each from the code and not from this document:
  1. *What the class can ask.* The suite builds its requests from the tables themselves: every key of `OFFERS.commands` as a call, as an act (sealed with a real assertion) and as a query of an operation id; every name of `OFFERS.feeds` and `MACHINE_FEEDS` as a `sub`; both views on both lanes as a session `sub`; and the five sheet names no row offers (`sheet.read`, `sheet.upload`, `sheet.session`, `sheet.cards`, `sheet.cardsBody`), each by name. A row added later is walked without an edit.
  2. *What the endpoint can hand it.* Every call site of `RemoteChannel.send` and `transmit`, and of `Subscription.subbed`, `snap`, `ev`, `control` and `end`, under `src/endpoint/` (`grep -n "\.send(\|\.transmit(\|\.snap(\|\.ev(\|\.subbed(\|\.control(\|\.end(" src/endpoint/*.ts`), each classed in the table as: never reached on a `web-cards` channel (with the check that says so), reached and holding nothing of a sheet, or reached and holding something of a sheet (with its standing step).
  3. *What the endpoint tells the hub.* Every call site of `HubLink.send` and of the notifier's `ctx.send`, and every field of `NotifyFrame`.
  4. *Every refusal and failure.* For each sheet path of §Q3 and §Q4, every `RefusalReason` its code can produce, every catch, every rejected dispatch and every timeout, read from `authorize.ts`' steps, `calls.ts`, `actions.ts`, `queries.ts`, `sheet-cards.ts` and `plane-b.ts`.
- **The differential suite** (`sheet-class-walk.test.ts`). Two worlds that differ only in a sheet the device's member does not own, and the whole of what the device and the machine saw compared: every message the device received, in order, with its sub and its body; every request the fake services' machine was asked, in order; every read of the bindings. Equal, for every request of the enumeration, or the test fails naming the request. The pairs of worlds: no record against a record with an open question; that record against the same record changing during the walk (a question added, answered, the record removed); each of these with the bindings ready and not ready, and with the spine's reads failing (a `sheet.session` that rejects, a `sheet.cards` that rejects, a `sheet.cardsBody` that fails as not fresh, a binding read that throws after `ready`), each failure also held until the caller's standing has moved. The callers: a member who holds nothing on the session (it is private), one for whom it is listed, one who views, one who converses, one who holds `manage` by a share; and the same requests naming an id no record names and an id that is no session id. Time is compared as the sequence of requests the machine was asked, which is what a path's time is made of; no wall clock is asserted.
- **The other direction**, in the same suite: an owner's whole transcript in a world where *another* session's sheet (not theirs) appears, changes and goes is equal to the world without it (a hidden sheet ends nothing, reorders nothing and delays nothing of theirs: C6.1's findings on order, on a feed ended by an unrelated sheet, and on a row's absence, asked of the part and of the cards beside it).
- **The hub** (`sheet-hub-walk.local.test.ts`, Miniflare). The frames the endpoint sends and what the hub then holds and sends, in the same pairs of worlds: for a private session and for one in a project the endpoint does not relay, equal in every byte (no frame, no push, no count); for a listed session, differing only in that session's `notify` frames (their number, their kind, and how many there are: V16a) and in the pushes to its owners: no new frame type, no new field, and to a member who does not own it nothing but the presence frames those `notify` frames make, each in today's shape (B14). And B15: a `web-cards` device on a channel carried by the hub's relay fetches a reference whose body holds a random marker; the marker is in the device's result, and is absent from every runtime log line the hub wrote (`runtimeLogs`), from every push body, decrypted, and from every byte of the directory Miniflare persists the hub's storage in (`startLocalHub` exposes its path for this; the suite adds the seam where it lacks one). The same marker put in a question's text is likewise absent, since this unit sends the hub no text.
- **What is fixed, and how.** A finding is fixed in the layer where one rule closes its class (a helper every path goes through, an order of steps), and the suite's enumeration is what shows the class closed. A finding that needs a decision this document does not carry stops the milestone and goes to the author.

**Does not touch.** `apps/desk-web`; anything a finding does not need.

**Proves.** B4, B14, B15's hub half, B17. The table below, filled, is part of the proof.

**Gate.** Class 1a, and `e2e:remote`, `e2e:lane-a`, `e2e:desk-web-hub` if a finding changed shipped code.

### M5 — The sheet on the phone's cards screen

**At its end.** In a driven browser with a virtual authenticator, against the hub's local runner and a real endpoint: a session's sheet is drawn under its request cards with the app's own components; an answer, a dismissal and a take back each leave under one passkey gesture and reach the record; a reference's body is fetched when it is opened; a Send whose acknowledgement was lost is settled by query after a reload and is otherwise sent again under the same keys; a second member in the same browser sees none of the first's drafts or Sends; the session's address opens its sheet. The grid's first load keeps its budget.

**Touches.** `apps/desk-web/src/cards/client.ts`, `cards.ts` (only to let a `sheet` body pass the guards by), `start.ts`, `register.ts`; new `sheet-part.ts`, `sheet-host.ts`, `sheet-memory.ts`, `sheet-words.ts` and their tests; `src/views/cards/ChannelCards.tsx`, a new `SheetGone.tsx` (the not-on-your-cards page); `src/shell/layout.ts`, `src/App.tsx`; `src/styles/app.css`; `package.json` (a dependency the components import that desk-web resolves only from the root today, if the build asks for it); `client.test.ts` (the pinned set). `apps/desk-web/test/local/endpoint.ts` (the harness gains a sheet world: the real sheet service over a temporary sminos home and the stand-in door, as `test/endpoint/sheet-world.ts` builds one, and the switch for a withheld capability); new `e2e-hub/cards-sheet.spec.ts`; `e2e/phone-load.spec.ts` (one added case, none edited).

**Interfaces.** Exposes §Q6. Consumes §Q1 (`questionDigest`, `SheetBoundSchema`, `SheetCardsBodySchema`), C6.1's `takePage`, `modelOfView`, `RemoteSheetBodySchema`, and the components as they are.

**Decisions.**

- The components are imported by relative path, as desk-web imports the request card (`../../../../src/renderer/src/sheet`), and nothing of `apps/sheet-page` is imported (X5: two directories and nothing else). `sheet-memory.ts` is desk-web's own file, modelled on the local page's.
- Everything of the sheet stays behind the `ChannelCards` chunk, which is already loaded lazily (`App.tsx`). `phone-load.spec.ts`' existing cases pass unedited; the added case asserts that the grid's load requests no chunk that the sheet's code is in (found by the built chunk that holds the string `data-sheet-question`).
- The gesture count is asserted, not assumed: the spec reads the virtual authenticator's signature counter (CDP `WebAuthn.getCredentials`) before and after each act. A Send of three answers moves it by one; a Dismiss by one, at the press; a Take back by one, at the press; a body, a query and a reload by none.
- A lost acknowledgement is made by the harness dropping the endpoint's `ack` and `done` for one operation (a switch on the harness's carrier), then the page reloading.
- The older endpoint and the endpoint with C6.1 alone are the harness started with `rl2.sheet` and `rl2.sheet-cards`, or `rl2.sheet-cards` alone, withheld. An older build of the page is not run: its half of B16 is M2's device that lists no capability (the messages it is sent are today's) together with this milestone's case that a session with an empty card set and no part draws "Nothing waits in this session.".
- The copy of V24 lives in `sheet-words.ts`. The screens are the owner's to see in M6; a change the owner asks for there is made in that file or in desk-web's layout, not in the components.
- The components draw at the card widths the parent's §8 fixes (the preview under the options below 560 px). The page gives the sheet the cards column's width and adds no layout of its own.

**Does not touch.** `src/renderer/src/sheet/` and `src/shared/sheet/` (but for nothing: a need is a finding); desk-web's frozen views; `apps/desk-hub`; `src/endpoint/` (a defect found here is fixed there and reviewed at high).

**Proves.** B1, B2, B7, B8 and B10 at the page, B15's "not requested until opened", B16's page half. Its tests also pin:

- `sheet-part.ts`: page 0 of two leaves the shown model as it was (drafts kept, by `reconcile`); both pages make the model; a subscription's end drops the model and keeps the memory; an `unavailable` state draws V24's sentence and keeps the last model's drafts in storage.
- What became of an act (§Q6): an answer the door judged `stale` at once (never seen queued) puts its draft back on the card with the components' stale mark and frees the question, from the stored verdict alone, also after a reload settled it by query; a key retired by `reconcile` loses its stored verdict. An answer the door called `queued` that the session refused before any view showed it queued: the next whole view frees the card, the draft is back, the note stands. An answer taken back from another surface and its question then rewritten: the same, and the card shows the draft as carried, with nothing calling it stale. Each row of §Q6's second table, on a sequence of views that skips the queued one as well as on one that shows it.
- `sheet-host.ts`: the digest of each of M1's three vectors is M1's literal (the page and the machine side agree); a `done` carrying the door's `busy` keeps the stored Send, and after the question is then rewritten and the page reloaded, "Send again" leaves with the first bound (and is refused by the machine side); a Send's stored entry exists before the act's bytes leave (the carrier's send is held and storage read); a resend carries the stored bound though the question was rewritten since (and is then refused by the machine side, which the sheet shows as its note with the drafts kept); each row of §Q6's outcome table; the query's loop ends at its bound.
- `sheet-memory.ts`: keys hold the member, the device id, the machine and the engine session; `sweepSheets` removes another member's and another pairing's keys and keeps this one's; `forgetSheets` removes all; a memory read twice restores the same draft objects.
- In the driven browser (`cards-sheet.spec.ts`), for a terminal session and a MAWS-run session, each running and stopped: the sheet is drawn; an answer reaches the stand-in door stamped `desk`; a stopped session's answer shows queued and its Take back takes it back; a stopped MAWS-run session with no request card shows its sheet and not "Nothing waits in this session."; a reference's `sheet.body` call leaves only when its viewer is opened (the harness's request log); a two-page sheet draws every card; a too-large reference draws the components' sentence.
- After a reload with a Send in the air: the same keys leave in the resend (the door's log), or no resend leaves where the query answered `done`.
- A second member (B10, V23a): with the first member's device record and key still in the browser's IndexedDB and the hub's `/api/me` answering a second member, the page opens no channel as the first member (the harness's endpoint sees no handshake), draws no board, no card and no sheet, reads no stored memory, has already removed the first's `desk.sheet.` keys, and the Device panel says the pairing is another person's; Forget, then the second member's own pairing, driven to its end in the same browser profile, draws the second member's cards and none of the first's.
- Against an endpoint without `rl2.sheet-cards`: the page's count of sheet requests is zero and a question and a permission card are answered as `cards.spec.ts` answers them.
- The address (V24): a terminal session the member owns opens its cards; an id the member's listings do not name draws the not-on-your-cards page; a push's tap still opens `/cards/<machine>/<session>`.

**Nothing in use changes, shown by:** `cards.spec.ts`, `cards-landing.spec.ts`, `cards-device.spec.ts` and every existing desk-web unit suite passing unedited but `client.test.ts`' pinned set; `e2e:desk-web` green. One thing in use does change, by V23a: a browser that holds one member's device while another is signed in draws no cards.

**Gate.** Class 1a, `e2e:desk-web`, `e2e:desk-web-hub`.

### M6 — The built screens, for the owner's look

**At its end.** The owner has what they need to look at the phone's sheet as built, and has said yes or what to change. The owner's ruling is that they see the built screens on a real phone before C6.3 ships: **the landing's pull request is not merged until that yes is recorded in Progress.**

**What is built.** A screens rig, `apps/desk-web/e2e-hub/cards-sheet.shots.ts`, run like the words rig (it asserts nothing and writes images), on M5's harness, in Playwright's WebKit and Chromium at a phone's viewport, light theme: the board with a session that has sheet questions; the session's cards with a request card above a sheet; a sheet of three questions with one answered in draft; the Send's foot; a card with options and a preview; a reference open; a queued answer on a stopped session with Take back; a pending outcome's receipt; the too-large card and the too-large reference; the unavailable state; the unreadable sheet; the not-on-your-cards page; "Not sent" with its note after a refused bound. And a look kit, `docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-look.md`: the images' names, and the steps of the real-phone session below, with nothing in it that names a person, a machine or an account.

**What only the real phone can show**, and so what the owner is asked to look at there: the passkey's own sheet for each act (how a gesture per Send, and one at once for a lone Dismiss and a lone Take back, feel in use: the owner's ruling "Ask at once" is seen here); the page as the phone's own browser and its installed web app draw it (the safe areas, the keyboard over the text field, the text field growing); a push arriving with the phone locked, once per ask, and its tap landing on the session; the time from the gesture to "Accepted" over a cellular relay.

**How the real-phone session is run.** It needs the owner and is arranged by the coordinator, not by the executor: a deployment of this branch's desk-web to the hub's staging configuration (`apps/desk-hub/deploy/README.md`: staging is where agents deploy), the second Mac enrolled there with a scratch terminal session that has taken the sheet and asked three questions, and the owner's phone paired by the owner. The executor prepares the kit and the rig, runs the rig on the second Mac (or through the gate, where the group uploads its output), hands the images and the kit back, and stops. What the owner changes is made on the branch, and the rig is run again.

**Does not touch.** Production: nothing is deployed there by anyone but the owner.

**Proves.** B19.

### M7 — Live on a Mac, the acceptance as written, the record

**At its end.** On the second Mac, a browser driven as a paired phone has read a real terminal session's sheet through a scratch endpoint and the hub in process, answered it under a virtual passkey, and the session's agent received the answer; a question asked while that Mac's spine was released pushed once; the times are written here. Every clause of the table above has its evidence named. After the parent's C5 has landed, the same run is made for a MAWS-run session, stopped and resumed.

**Touches.** New: `test/live/sheet-phone.live.test.ts`, in the `live` project, built on C6.1's rig (`test/live/sheet-remote.live.test.ts` and its support: one scratch daemon over C4's scratch, enrolled to the Miniflare hub, the real door, a fake sminos stating the session's record). This document's Progress, its "As run" table and its retrospective. `docs/tech-debt-tracker.md` for a limit accepted.

**Decisions.**

- The hub in process serves the built page (`apps/desk-web/dist`) and carries the channel over its relay, so the answer crosses the path a phone's does. The browser is Playwright's Chromium with a CDP virtual authenticator, paired as a `web-cards` device by the rig as `cards.spec.ts` pairs one.
- The spending cap is US$0.50 for all of this child's live runs together, held by the rig's own guard (C6.1's M4 found the engine's flag bounds only a printed run); the model is Haiku, through the gateway on that Mac's loopback.
- The daemon runs with `MAWS_SPINE_QUIET_MS=5000`. The quiet step closes the browser's channel, waits for `[spine] released` in the daemon's log, and only then has the terminal's agent ask.
- The MAWS-run step is not run until the parent's C5 is on master. Until then its Progress line stays open, says so, and blocks nothing else: the landing does not wait for it.
- The rig's teardown kills each engine's whole process tree or process group, never the engine's pid alone: the engine's Bash-tool children (a shell and a file-wait loop) outlive a kill of the engine (the parent's C5 found fourteen such pairs left on the second Mac by its live runs, whose `e2e/support/sheet-live.ts` teardown kills pids). The run's end asserts that no process under its scratch root is still running; this is the fix and the proof C5 left to this milestone (C5's tracker entry).
- Times are one observation each for an act (a put cannot be repeated without changing the record) and the median of three for a read, as in C6.1's M4.

**Does not touch.** The owner's profile, home, sminos home, org or phone; any deployed hub.

**Proves.** B18; B3's delivery and B13 live. The steps and what each must show are Concrete Steps.

**Gate.** Class 1a on the head the run names; the live run by hand on the second Mac.

## The walk

Filled by M4: one row per call site or frame the enumeration found. A row is closed by a test, never by a sentence.

| what is handed over or told | where (file, symbol) | reached on a `web-cards` channel? | what of a sheet it can hold | the step that judges it | the test |
|---|---|---|---|---|---|
| | | | | | |

## Concrete Steps

Working directory: the worktree's root. A gate tests the committed head. While the Linux runner pool is down, every command below takes `--class1a linux`.

**Before M1.**

    git fetch origin && git merge origin/master

**M1.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:sheet-page,e2e:transcript,e2e:cross-build

While iterating, one file at a time, for example `pnpm vitest run src/shared/sheet/bind.test.ts`. After the registry changes the three pinned files are committed with the change (the manifest from the generator's own output, printed on Actions by a throwaway commit). Expect `GREEN <run-url>`; a `FAIL` names the gate and its log.

**M2.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote,e2e:lane-a,e2e:desk-web,e2e:desk-web-hub,e2e:cross-build

RED first, on a throwaway commit holding only the three tests M2's Decisions name: `sheet-class.test.ts` fails with `class` where `accepted` is expected, and `sheet-cards.test.ts` with `ended unavailable`.

**M3.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote,e2e:lane-a
    scripts/ci-gate.sh "$PWD" --gates e2e:daemon-idle-enrolled

RED first for the two tests M3's Decisions name. The second command runs on a Mac lane and is expected green with the bound the group already holds.

**M4.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes

`sheet-class-walk.test.ts` prints one line per request walked and fails naming the first whose two worlds differ. To see that it can fail: a throwaway commit that makes `lostAs` answer `grade` for the class turns it red at `sheet.body` for the caller who views.

**M5.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:desk-web,e2e:desk-web-hub

**The branch review**, then the pull request for M1 to M5 with M6's and M7's rigs, with `--gates all` on its head. It is opened and not merged.

**M6.** On the second Mac, with the tree built from the branch's head (`pnpm install && pnpm build && pnpm --filter desk-web build`):

    SHOTS_OUT=/tmp/<a new directory> pnpm --filter desk-web exec playwright test -c playwright.hub.config.ts e2e-hub/cards-sheet.shots.ts

Expect one image per scene of M6's list under `SHOTS_OUT`, in each browser. The images and the look kit go to the coordinator. The owner's answer is recorded in Progress with its date.

**M7.** On the second Mac, with the same build and `<doperpowers>` a checkout whose sminos has the sheet and `sminos sheet surfaces` (C6.1's M4 names the revision it needed):

    SHEET_LIVE_DOPERPOWERS=<doperpowers> SHEET_LIVE_OUT=/tmp/<a new directory> SHEET_LIVE_PORT=47593 \
    SHEET_LIVE_MODEL=haiku SHEET_LIVE_BUDGET=0.50 ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
      MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-phone.live.test.ts

1. The hub starts in process and serves the page. The one daemon starts over the scratch, enrolls and is listed; its `h2` lists `rl2.sheet-cards`. The browser pairs a `web-cards` device with a virtual passkey and opens the board: empty.
2. A terminal session in the scratch project, with the sheet's setting on, is asked to put three questions on its sheet in one call, one referencing the project's README. The fake sminos states the session as a lane A member owned by the paired member. The hub's `pushes` holds one push for the session, `waiting`; the board shows the session with "3 waiting".
3. The browser opens the session: three cards, in the record's order. The time from the navigation to the cards drawn is noted, median of three opens.
4. The README's reference is opened: its text is drawn, and the daemon's log shows one `sheet.cardsBody`, after the tap. Its time is noted, median of three.
5. The first question is answered and sent: the authenticator's counter rises by one; the card reads accepted; the agent's next message quotes the answer; the inbox's line reads `by: 'desk'`. The times from the gesture to `ack` and to `done` are noted, one observation each, and set beside `ACK_MS` and `SHEET_DONE_MS`. The board reads "2 waiting", with no new push.
6. The second question is dismissed: one more gesture, at the press; the agent is told it was dismissed.
7. The browser's page is closed. After `[spine] released` in the daemon's log, the agent is asked to put one more question on its sheet. The daemon's log shows `[spine] loading (event)` and no engine host started; the hub's `pushes` holds exactly one more push; the browser, opened again, shows the new question and the board reads "2 waiting". The new question is answered and sent (one gesture); the board reads "1 waiting", with no new push.
8. The daemon is stopped and started again over the same profile. No push follows; the board's number is unchanged.
9. The terminal is closed. The third question is answered: its card reads queued, with Take back, and the board no longer lists the session. Take back: one gesture; the card is a draft again, the board reads "1 waiting", and the hub's `pushes` holds no new push (V16). It is answered again and left queued. The board no longer lists the session (V22), and the session's address still opens its sheet.
10. Everything is stopped; no process names the scratch.
11. *After the parent's C5.* The same for a MAWS-run session launched in the scratch by the rig: steps 2 to 6 while it runs (its listing under its app session id); then the session is stopped, its engine host parked, and a question it left open is answered from the browser: queued; the session is resumed and its agent receives the answer.

**As run** (filled by M7):

| step | time (ms) | beside which bound | on which head |
|---|---|---|---|
| 3 · the sheet drawn (median of three) | | | |
| 4 · a body (median of three) | | | |
| 5 · the put, gesture to `ack` | | `ACK_MS` 10,000 | |
| 5 · the put, gesture to `done` | | `SHEET_DONE_MS` 40,000 | |
| 7 · the record's write to the push at the hub | | `SHEET_WATCH_POLL_MS` 60,000 | |
| 11 · the same five, a MAWS-run session | | | |

**The landing.** Merged once M1 to M5 are reviewed, the branch review is closed, the owner's yes is in Progress (M6) and M7's steps 1 to 10 have passed on the head. Deployment order, which is the owner's: the page (desk-web, with the hub's production deployment) before a MAWS build from this master runs on a machine whose sessions take the sheet; the other order shows the composite's stated limit and nothing worse.

## Outcomes & Retrospective

Pending — written when the child closes.

## For the composite's writer

State, like Progress: each sentence of the composite, read at the parent pin, that this child's work makes false or incomplete, with the replacement proposed. Binding sentences stand until the writer rules; the entries are proposals. The list as first written (items 1 to 10) was taken into the composite at `758fe96ac`, but for what follows.

1. **§6, "The count", and Y1.** Two of the first list's item 5 were not taken: that a record the machine cannot read leaves its contribution standing (V20), and that the notifier reads the waiting ids through a synchronous seam beside the bindings, which is one of "the endpoint's reads of the spine" Y1 lists (V15). *Proposed:* "A sheet the machine cannot read keeps the contribution it had." in §6; and Y1's list of the endpoint's reads gains "the sheet service's verified waiting ids, read synchronously".
2. **C6.3's acceptance, two clauses that §6 now qualifies.** "a body is refused … for a closed question's reference" reads by the reference, where §6 now says the check is by its hash (a file that an open question also references is served); and "the member who does not own a session receives no frame from this unit beyond the count they receive today" reads as no additional frame, where §6 now says such a member may receive frames of today's kinds more often. This child proves the clauses as §6 states them (B5 by hash; B14 as today's shape and kinds, V16a). *Proposed:* "for a reference that no open question holds", and "receives no frame of a new kind or shape from this unit".

**What C6.2 and this child both touch** (authored at the same time; whichever lands second merges master first): `src/shared/ipc/wire.ts` with its three pinned files and `WIRE_MINOR`, if C6.2 adds a command; `test/support/sheet-device.ts` (this child adds the ping's answer, the part and the sealed act; C6.2 may add its own helpers) and `test/endpoint/sheet-world.ts` (this child adds a passkey to its `web-cards` device); `src/endpoint/endpoint.ts` (this child's predicates and wiring, beside whatever C6.2 needs of `sheetListed`); `docs/tech-debt-tracker.md`. This child does not touch `SHEET_ENDPOINT_ONLY`, `DEVICE_CAPABILITIES`, `src/main/` or the renderer's store, and adds to no contract C6.2 consumes: Y1's native rows, feeds and shapes, and Y2, are as C6.1 fixed them. The letters this document took are V (decisions), §Q (interfaces) and B (acceptance clauses).

**What C6.4 finds here:** the address of V24; `sheetCardsOffered()` and the endpoint's enrolment and connection, which its second registration follows; `sminosHome` resolved outside the spine in `src/mawsd/sheet-watch.ts`, as the page server resolves it.

**For the owner, through the coordinator** (answered 2026-11-29): a session whose every question has a queued answer leaves the phone's board (V22, as planned); the push keeps today's words; the four sentences of V24 are the owner's to see on the built screens at M6.
