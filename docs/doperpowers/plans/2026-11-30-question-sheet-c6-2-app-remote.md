# Question sheet, C6.2 — the MAWS app, for a session on another machine: execution (2026-11-30)

> **Composite:** `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child **C6.2** (The MAWS app, for a session on another machine). **Parent pin:** `ae6bd217a` (the last commit of that file on MAWS master, read at master `99caf19e2`; SHA-256 of the file's body as read: `0b05857e220cb792c6400d80c0fa41e291a5add872f1c3a5321f14b8bf0319ce`). Re-pinned before M3 from `b132c1b96` to `758fe96ac`, and before M4 to `ae6bd217a`: those commits took every entry this document had listed for the composite (§3's attention, §1's private session, the acceptance's resent Send and its restart sentence under the owner's ruling, C6.1's note on the feed's snapshot, a failed put's reason alone, and the files both surface children change), and moved nothing this child builds. **Ticket:** MAWS board #900, under #871 and #600. The child's section in the composite ("### C6.2: The MAWS app, for a session on another machine") is its spec, and the composite's section 5 its design. Sections 1 to 4 and 8 are read for what this child consumes; the contracts Y1 and Y2 bind it as a consumer, in the shapes C6.1 fixed in `docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md` (its §P1 to §P9 and its "As built" notes). The composite's parent, `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, is read for its §8 and its contract X5. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Written against:** this branch's code at `acdac8280` (C6.1's landing head; C6.1's M1 to M3 are in it). Every fact below about what exists was read there and names its file and symbol. Master has moved on to `99d5a9e8b`, which adds C6.1's live rig (`test/live/sheet-remote.live.test.ts`) and the Task Board's local page; of the files this document names it changes one, `src/renderer/src/transcript/view/context.tsx` (the board's own actions), and no fact below. `WIRE_MINOR` there is 67 still. **Before M1:** merge `origin/master` into this branch and read the composite again; if its commit is no longer `b132c1b96`, re-pin this header and take what moved into the sections it bears on.
>
> **Read before M1:** the composite whole; C6.1's execution document, its §P1, §P5 to §P9 and the three "As built" notes; C3's plan `docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md` (its "Words", §F to §I); the opening comments of `src/main/lane-b/remote.ts`, `src/main/lane-b/remote-attention.ts`, `src/main/machines/remote/acts.ts`, `subs.ts`, `dispatch.ts` and `capabilities.ts`, of `src/main/attention/notifier.ts`, and of `src/renderer/src/stores/sheet.ts`, `stores/attention.ts` and `lane-a/remote-connect.ts`, which are the design of what this child changes, written where it is built.

After this child, a person at the MAWS app on one Mac can answer the question sheet of a session that runs on another Mac. The session's row in Needs you says a question waits, the side sheet opens with its questions, an answer, a dismissal and a take-back sent there reach the session's sheet on its own machine, and the transcript's row of the call reads what became of each question. It holds for a terminal session and for a session MAWS runs, running or stopped. A machine whose endpoint does not serve the sheet is shown as today and is asked nothing of it.

To see it working: the remote e2e group (`e2e:remote`) opens a session of a second machine from the app, opens its sheet, sends an answer and reads it in that machine's record; its cases are listed under M4. The owner's look at it on two real Macs is the composite's recomposition, not a step of this plan.

What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-11-30) This document written against this branch at `acdac8280`.
- [x] (2026-11-30) The document's buildability review: eleven findings, all taken (the sheet of a session with no summary, the window's store guarded before main speaks, a machine that stops serving, the older peer's own case, the terminal fixture's index record, B's restart, what a cut link loses, a held item's startup silence, a too-large closing's kind, the no-channel put, no local runs). The composite re-pinned to `b132c1b96`.
- [x] (2026-11-30) The re-check of that repair: five findings. Four taken (a session said gone invalidates what the window holds of it; a machine's serving is followed by its listing, not its generation; the cold case seeded before the app starts; case 3 claims its outcome alone). One taken in part: the sentence on a row after a `/clear` said more than the design gives and is corrected; binding a row to its transcript's engine session is declined, since a session of this Mac behaves the same and that path is C3's (logged in the tracker by M3). It is the document's last review: the milestones' task reviews and the branch review check it from here.
- [x] (2026-11-29) Before M1: `origin/master` at `99d5a9e8b` merged (`792bbe598`); the composite's last commit is still `b132c1b96`, so the pin stands; of the files named here master changed only `transcript/view/context.tsx`, as the header says.
- [x] (2026-11-30) M1 — The attention feed as a device that lists `rl2.sheet` is sent it: the reader, silence, a terminal session's row.
- [x] (2026-11-30) M2 — The sheet over a machine link: main's adapter, the link's gate, the feed.
- [x] (2026-11-30) Before M3: `origin/master` at `9cb69b77b` merged (`d212fa1ef`); the composite re-pinned to `758fe96ac`, its four absorbed entries dropped from the last section.
- [x] (2026-11-30) M3 — The window: sheets per machine, the side sheet, the row and the waiting card.
- [x] (2026-11-30) Before M4: `origin/master` at `99caf19e2` merged (`cb4eb9289`): C5 (WIRE_MINOR 68; its `post` rule for a sheet item MAWS holds, which the merge keeps in-app only for another machine's item) and the pool-outage fix (`e2e-build` follows `--class1a`). The composite's pin is unchanged.
- [x] (2026-11-30) M4 — The remote e2e group: the acceptance as written.
- [x] (2026-11-30) The branch review (medium rung): four findings (two on the persisted set's pruning, two on a watched read's recovery), fixed in `441924fb7`; its one narrow confirmation found one more (a retry of a permanent error), fixed in `e9523d4cc`.
- [x] (2026-12-01) The landing: `origin/master` at `bdc3e2e5c` (the Task Board's B3 and B2) merged (`73dd6adb0`, its suite's closing restored in `d7f410d6b`); `--gates all` run 46550400291 with class 1a again on the fixed head (46556496586); the two reds left are not this change's (the pull request's Validation Evidence). One pull request, M1 to M4, handed to the coordinating session.

## Words this document adds

The composite's parent defines terminal session, MAWS-run session, sheet, question, asker and surface. C3's plan adds the model, the spine, the stand-in door (`test/support/fake-sminos-cli.mjs`) and the surface's memory. C6.1's document adds lane A and lane B (the code's names for a terminal session and a MAWS-run one), the view, a page, a cut, a stub, a lookup, and "both sides listed `rl2.sheet`". Added here:

- **The app** is the MAWS app under change, on the Mac the person sits at. **The machine** is another Mac whose sessions it shows. **The link** is the app's `RemoteLink` to that machine (`src/main/machines/remote/link.ts`): one object per machine that lives across the sealed channels it opens, one after another, to the machine's endpoint. A **channel** is one such connection; its **listing** is the capability list the endpoint sent in its handshake (`RemoteLink.peerCapabilities()`), null while no channel is current.
- **Main** is the app's Electron main process (`src/main/`); **the window** is its renderer (`src/renderer/src/`). The window invokes a command at a machine (`MawsBridge.invoke(name, input, { machine })`) and hears an event with the machine it came from; main's router hands a command for another machine to the remote adapters (`routeLaneB` around `routeLaneA`, composed in `src/main/app.ts`).
- **An address** is `<machine>/<bare id>` (`src/shared/machine/address.ts`). The IPC boundary lifts an `AppSessionId` and an `AttentionId` to an address on their way to the window; an engine session id is never lifted.
- **A row** is the id under which the app shows a session of another machine. A MAWS-run session's row is its app session id on that machine; a terminal session's row is its engine session id (`RemoteRow.session`, `src/shared/ipc/schema/org.ts`: "lane A: the engine session id; lane B: the appSessionId"). Rows come from the org's listings (`remoteRows` in `src/main/app.ts`; `ListedSession` in the window), which is what main's `laneOf(machine, session)` reads.
- **A wire group** is one app session's items as the machine's attention feed sends them: `{ appSessionId, items }`, the app session being the one the machine's index joins the items' record to.
- **The mirror** is the window's list of a remote terminal session's own requests, written from its lane A state while a page watches it (`applyMirrored`, `src/renderer/src/lane-a/remote-connect.ts`).
- **The app's quiet period** is `REMOTE_STARTUP_SILENCE_MS` (30 s, `src/main/attention/notifier.ts`): a machine's first attention snapshot that arrives within it of the notifier's start raises no notice.
- **A sheet key** names one session's sheet in the window's store: the engine session id for this Mac, `addressOf(machine, session)` for another machine (Z12).

Interface sections are §Q1 to §Q6 (C6.1's are §P). Decisions are Z1 to Z21 (the charter's are D-, C3's S, C4's T, C5's F, C2's U and K, C6.1's N). Acceptance clauses are B1 to B8.

## Verification

- This document: the buildability review (the composite's Verification), once, and one narrow re-check of its repair.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed before M2 and M2 before M3, each consuming the one before; M4 consumes all three.
- The branch: doperpowers:review-code at **medium** (the composite's Verification names that rung for C6.2: it adds a consumer of an endpoint surface already reviewed at high, and widens nothing the endpoint admits). One landing, M1 to M4.
- A fix M4's cases force in `src/endpoint/` is not this child's to make (see "For the composite's writer"): it is reported and the case that needs it is marked blocked.

## Constraints on every milestone

**Binding inheritance.**

- The engine is unmodified (charter D-1). Nothing here touches it.
- The composite's §1 and the parent's X5 and X2: the app reads another machine's sheet through that machine's endpoint and nothing else, and writes through `sheet.put` there. No record is read by the app, and no second path to the door is made.
- The composite's §4: no remote caller is sent the model. The window never asks `sheet.read` or `sheet.upload` of another machine, and main refuses both before the link (as `dispatchOverLink` does today).
- The composite's §3 and §5: the app asks an endpoint that did not list `rl2.sheet` for nothing of the sheet: no call, no act, and above all no `sub` of the `sheet` feed, on any channel, a channel the link opened by itself after a reconnect included (Z3). An older endpoint closes the channel on a feed name it does not know.
- Y1: the names, the grades, the feed's bodies, the attention feed's bodies where both sides listed, the pages and the lookups are C6.1's, read with its schemas (`src/shared/sheet/view.ts`, `src/shared/sheet/model.ts`). This child changes none of them and no file under `src/endpoint/` but the one list C6.1 left for it (`SHEET_ENDPOINT_ONLY`, `offers.ts`).
- Y2: a remote body is read with `RemoteSheetBodySchema`, never through the registry's `sheet.body` output; the window's remote host hands the viewer a `RemoteSheetBody`; `tooLarge` from `modelOfView` reaches `SessionSheet`. The components are C3's and C6.1's and are changed in one place only, a sentence of copy (Z17).
- Nothing in use changes. Against an endpoint that does not list `rl2.sheet`, and for every session of this Mac, each existing suite's behaviour is the same. Each milestone's "Proves" names the suites that show it and the existing cases it had to edit, with the reason.
- The composite's section 5: a remote host has no `saveImage` and no `openFile`.

**The repository's rules and the environment.**

- Gates run on GitHub Actions: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` is class 1a; an Electron e2e group is `--gates e2e:<group>` and runs on a Mac lane; a call naming no gates is refused. While the Linux runner pool is down, add `--class1a linux`, which runs class 1a and the pool-only groups on hosted runners. A gate tests the committed head.
- Nothing is installed, built or run on the machine the executor works on: it may have no dependencies at all. Every suite, the app, a daemon and every e2e spec run through the gates. A test that must be seen red before a change is shown red by a gate on a commit that holds the test alone, which is on no branch that lands (C6.1 showed its red runs so).
- No live run is part of this plan (Z20). The composite's live check of C6.2 on two real Macs is its recomposition.
- **Both repositories are public.** No file, test, fixture, document or commit message carries a path under a person's home, a machine's name, an account or the version of installed software. Fixtures use invented names and paths (`/Users/me/…`). The pinned set under `test/fixtures/sheet/set/` is never edited: a test that needs another record builds it in a temporary directory (`seedRecord`, `rewriteState`, `stageOutcome` in `test/support/sheet-records.ts`).
- Light theme is the default; components use tokens only. This child adds no colour and no size. Copy lives in `src/renderer/src/sheet/copy.ts` and follows the word cut's rules.
- **No wire change.** Every command this child sends exists in the registry (C6.1's M1), so `WIRE_MINOR` does not move, and neither do `wire-manifest.json`, `wire-fingerprint.json` or `routes.json`. `RL2_PROTOCOL.minor` does not move either (Z18).

**Files shared with a build in flight.** Whichever lands second merges master first.

- With the parent's C5 (branch `question-sheet-c5`, read at its head on 2026-11-30): `src/main/attention/notifier.ts` and its test (C5 changes one line of `post`, the in-app rule for a sheet item of a session this Mac holds; this child changes `onRemote` and the calls' key), `test/lane-b/offer-coverage.test.ts` (C5 appends a block), `test/support/sheet-records.ts`.
- With C6.3 (branch `question-sheet-c6-3`, authored beside this document): `src/endpoint/offers.ts` (this child removes `SHEET_ENDPOINT_ONLY`; `SHEET_ROWS` stays), `test/lane-b/offer-coverage.test.ts`, `src/renderer/src/sheet/copy.ts` (one sentence added here), `docs/tech-debt-tracker.md`. This child does not edit `apps/org-protocol/`, `test/support/sheet-device.ts`, `src/shared/sheet/`, or any component under `src/renderer/src/sheet/` but `copy.ts`.

**Facts of the code at the pin.**

- **A command for another machine goes to an adapter or to the manager's path.** `routeLaneB` (`src/main/lane-b/remote.ts`) gives lane B's adapter every name its `handles` takes; anything else reaches `dispatchOverLink` (`src/main/machines/remote/dispatch.ts`), which sends only a command graded plainly `list` or `view` and refuses the rest `act-required` before the link. The sheet's commands are graded by effect (C6.1's N6), so today each is refused there. `test/lane-b/offer-coverage.test.ts` holds every offered act of a registry command to lane B's `handles`, and every offered call it does not handle to a plain grade; the sheet's five names are exempt through `SHEET_ENDPOINT_ONLY`, with a case of their own that this child retires.
- **Lane B's adapter is composed of parts**, each made by `createRemoteLaneB` with the link accessor and the roster: `createRemoteAttention` (`remote-attention.ts`), `createRemoteArtifacts`, `createRemoteCheckout`, `createRemoteConnectors`. The attention part already serves both kinds of session. The adapter holds `deps.laneOf(machine, session)`, the lane of the org's listed row or null, and is told when the rows change (`refresh()`, called from `src/main/app.ts`).
- **A capability gates a request per channel.** `REMOTE_NEEDS` (`src/shared/ipc/remote-unavailable.ts`) names the capability an offered command needs; lane B's adapter reads the channel's listing before a call and sends the call `oneChannel` (the pattern of `GIT_READ_CALLS`), because the link otherwise holds a call made with no channel for the next one and resends one whose channel ended, to whatever peer that is. An act carries `requires`, which the link judges at each transmission (`ActRequest.requires`, `acts.ts`). A subscription is kept by the link across its channels and sent again on each; the link's table gates a feed by name against the channel's listing and ends it `not-offered` unsent (`subs.ts`, the `gated` map: `artifacts`, `browser.inventory`, `channel`). `MachineFeedRequest` there does not name `sheet` yet.
- **An act answers at its outcome or at the pending bound.** `ActHandle.outcome` never rejects. The link reseals an act that was sent and never acknowledged when its channel is lost, under the same operation id, and queries every other unsettled act up to the ledger's horizon (`acts.ts`). Lane B answers the window at the outcome or at `sendPendingMs` (`REMOTE_ACT_PENDING_MS`, 60 s, `src/shared/machine/remote-pending.ts`) with the pending words, and the act goes on being queried (`bounded`, `pendingResult`, `outcomeAsResult` in `remote.ts` and `remote-outcomes.ts`). The machine's own bound on a put is the sheet service's 25 s; nothing else times it (C6.1's M2 "As built").
- **`isAction` drops an `action.session` that comes without a `context`** (`apps/org-protocol/src/action.ts`), and the endpoint's `sheet` rule refuses an act that carries a `context` or a `requestDigest` as `malformed`. A sheet act names its session in its args alone.
- **The attention reader takes an array.** `snapshot` in `remote-attention.ts` logs and drops a snapshot that is not an array; a change is read through the `attention.changed` schema, whose `silent` is optional already. It keeps each wire group under its app session, in the wire's order, says a snapshot as `remote.attention { machine, items, greyed }` and a change as `attention.changed` from the machine (`emitFrom`).
- **The order of sessions on the wire is the caller's own chronology.** C6.1 orders the sessions of an attention snapshot by the earliest `createdAt` among the items sent to that caller, and the notifier's `onRemote` walks `held.sessions` in that order after a reconnect. A reader that regroups must keep it.
- **The notifier raises another machine's item once.** `onRemote` (`notifier.ts`) keys what it has met by machine and item id (`remoteSeen`), takes a machine's first snapshot as restored only within the app's quiet period (`remoteMet`, `REMOTE_STARTUP_SILENCE_MS`), and tells a sheet question once per call (`firstOfCall`, keyed by `callOf`: machine, app session, call). A sheet item is told in-app only, and only while the app is focused: `post` returns before any system notification for one, so an unfocused app raises nothing observable for a sheet question.
- **A sheet item's id is stable across a daemon's restart**: `sheet:<engine session>:<question>` (`src/shared/attention/sheet-item.ts`). The machine's sheet service holds silent the questions each record held at its first scan (`feedSheetItems`, `src/services/sheet/attention.ts`), for the service's life; a daemon that starts again scans again.
- **A terminal session's sheet item arrives under the machine's index.** `feedSheetItems` lists a record's items under the app session the machine's index joins the record to, a terminal session's too, and the endpoint sends that group as it is where both sides listed (C6.1's §P7; `test/endpoint/attention-feed.test.ts`, the cases on `app-t`). The app has no row at that id: a terminal session's row is its engine session id.
- **The window's attention store lets the mirror own a terminal session's list.** `replace` in `src/renderer/src/stores/attention.ts` skips a feed item of a mirrored session ("the feed carries no terminal session's item"), and `applyMirrored` replaces the session's whole list.
- **The window's sheet store is this Mac's.** `connectSheets` (`src/renderer/src/stores/sheet.ts`) applies every `sheet.changed` it hears without reading the machine it came from, lists with `sheet.list`, reads a watched session with `sheet.read`, and keys everything by the engine session id. `selectSheetSession` matches a summary's `appSessionId`. Its readers are the side sheet (`tools/sheet/`), the transcript's row (`transcript/view/rows/SheetRow.tsx`), the waiting card (`request-card/WaitingCard.tsx`), the Overview's card and the channel's Waiting (`SheetInPlace`, `selectSheetHeld`, `selectSheetsHeld`).
- **`openSheet` returns for another machine's session** (`tools/sheet/SheetTool.tsx`), and `SheetTool.test.tsx` holds a case for it.
- **The window knows a machine's listing.** A roster entry carries `capabilities`, the endpoint's list (`src/shared/ipc/schema/machines.ts`), and `takeRoster` in `src/renderer/src/ipc/events.ts` is where a machine's link is seen up at a new generation.
- **A memory settles an act from the model's `sent`.** `reconcile` (`src/renderer/src/sheet/memory.ts`) reads each act's state by key from `model.sent`, and `settle` releases a Send the door refused (`refused`, `no-sheet`, `unavailable`: drafts kept, a note "Not sent: …") and holds one that is `busy` or `failed` to be sent again under the same keys.
- **The remote e2e scene** (`e2e/support/remote-scene.ts`): machine B is a private `mawsd` with no app (`startProfileDaemon`), enrolled in a local org, with a fake sminos on its RL10 socket that lists its sessions; A is the app under test. `bEnv: { MAWS_E2E_ENDPOINT_WITHOUT: '<capability>' }` makes B's endpoint withhold a capability. `aHub` and the direct pipe cut and restore A's way to B. `startProfileDaemon` makes B's sminos home afresh and removes it at `stop`, exposes neither, and has no restart. The scene's openers (`laneBOpened`, `terminalAgent`) are functions inside `e2e/remote.spec.ts`. `e2e:cross-build` runs this tree against a peer build, one case with the peer as machine B (`buildRoot`). The gate refuses that group against a peer of this tree's own wire minor unless the peer is named with `--peer-exact`; this branch's merge base with master has this tree's minor (67), so the group is always run here against a named older peer: `ad9b85fb6`, a first-parent master commit from before C6.1 landed (wire minor 66; its `MACHINE_FEEDS` are `attention`, `artifacts` and `channel`, so its endpoint closes a channel that names the `sheet` feed).
- **A machine's `sheet` feed and its list hold only sheets with something on them** (C6.1's N18; `SheetFeed` in `src/endpoint/sheet-feed.ts`): a sheet whose questions are all closed has no summary there, though `sheet.view` and `sheet.lookup` answer for it.
- **A closed entry has strings without a bound in every variant.** `SheetClosedSchema` (`src/shared/sheet/model.ts`) carries a `header` and an asker for `answered`, `dismissed` and `withdrawn` alike, and a lookup answers an entry over `SHEET_LOOKUP_ENTRY_BYTES` by its id alone, whatever its kind.
- **A sheet item needs the machine's index.** `feedSheetItems` tells nothing for a record whose summary has no `appSessionId`, which is the case until the machine's index has discovered a transcript of that engine session (`sessionOf`, `src/services/spine-root.ts`). The fake sminos lists a terminal session and serves its plane from memory; it writes no transcript on B.
- **The endpoint acknowledges an act before it runs it.** `Actions.#execute` (`src/endpoint/actions.ts`) sends `ack accepted` and then dispatches `machine.op`. An act whose acknowledgement arrived before its channel was lost is queried on the next channel (`ActTable`, `acts.ts`); only one never acknowledged is sealed again.
- **The scene's fake sminos holds one connection.** `startRemoteScene` reads B's `rl10.json` once and `startFakeSminos` speaks on that one socket (`e2e/support/fake-sminos.ts`); a B that starts again has a new socket and knows no session until it is told again.
- **The two-build group's case with the peer as machine B skips for most peers.** It is U6f's (`u6fPeer`, `e2e/cross-build.spec.ts`): it skips when the peer's endpoint lists `rl2.outside-files`, and turns a B that fails to start into a skip. A green run of the group therefore says nothing of this app against an older endpoint unless a case of this child's ran.
- **`test/support/sheet-device.ts` answers no ping**, so the endpoint closes a channel a suite leaves idle for about 15 s.

## Decisions settled at authoring

Each is a choice the composite left to this child. Where one makes a sentence of the composite false or incomplete, the sentence is in the last section.

**Main**

- **Z1 · The adapter is a part of remote lane B, `src/main/lane-b/remote-sheet.ts`, and lane B's `handles` takes the sheet's five names.** The offer-coverage suite's rule is written against lane B's `handles`, and the attention part beside it already serves both kinds of session. A third router wrapper beside `routeLaneA` and `routeLaneB` was weighed and lost: the suite and `ANSWERED_IN_MAIN` would each need a third case for no gain.
- **Z2 · The window asks the registry's own commands at the session's machine, and main is transport.** `sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.put` and `sheet.list`, invoked with `{ machine }`, are answered by the adapter; the window holds the pages and builds the model with C6.1's pure functions (`takePage`, `modelOfView`). So there is no new command, no new event and no wire change. Main building the model was weighed and lost: main would hold a second copy of every page and would need the keys of each window's memory to ask the lookups, and `tooLarge` would need a new shape to cross to the window.
- **Z3 · Every request is gated on the channel it leaves on.** A call is made only after the current channel's listing was read and holds `rl2.sheet`, and goes `oneChannel`, so the link never carries it to another peer; with no channel or no listing it is answered here. The act carries `requires: 'rl2.sheet'`. The `sheet` feed's `sub` is gated inside the link's table (`subs.ts`), because the link sends a kept subscription again on each new channel by itself: a check in the adapter alone would let a machine that restarts as an older build be asked the name. `REMOTE_NEEDS` gains the five names with `rl2.sheet`.
- **Z4 · One source for a machine's summaries: the feed.** Main keeps what the `sheet` feed said (a snapshot replaces, a change replaces one session), answers `sheet.list` at that machine from it with the neutral door, and says every session of each snapshot as `sheet.changed` from the machine, with `summary: null` for a session it held that the snapshot no longer names. `sheet.list` is never sent over the link. A call beside the feed was weighed and lost: two answers of one fact, with a race between them to settle on every reconnect. Every session of a snapshot is said, not only one whose summary moved, because a view can change under an unchanged summary and a window re-reads a watched session at each word of it.
- **Z5 · A put is one `machine` act, answered at its outcome or at the pending bound, always as a `SheetPutResult`.** `{ action: 'sheet.put', args: { session, lines }, executor: 'machine', requires: 'rl2.sheet' }`, with no `session`, `context` or `requestDigest`, and the link's default step-up (`if-asked`; C6.1's N7: none is asked of a native device). The lines go as the window built them: the keys are the window's, and the machine stamps `by`. The answer is bounded by lane B's `sendPendingMs`, which is above the door's 25 s. The outcome is read as `outcomeAsResult` reads any act's and then put in the sheet's own terms (§Q4), so the components' existing rule decides: a refusal that would meet the same lines again releases the Send with its reason, anything else holds the lines to be sent again under the same keys. A Send that is held and sent again is a new act with the same keys, which the session's step applies once (C6.1's A7 and A17); main keeps no table of Sends.
- **Z6 · A body too large crosses from main to the window as the refusal it is.** The endpoint answers `sheet.body` over the bound as `{ kind: 'too-large' }` (C6.1's N17). The registry's `sheet.body` output has no such member and may not gain one (a changed union is a breaking wire change). So the adapter parses the answer with `RemoteSheetBodySchema`, answers a local-shaped body as the command's value, and answers `too-large` as the error every too-large call result is to the window: `ipcError('internal', …, { refusal: 'too-large' })`. The window's remote host turns that one refusal into `{ kind: 'too-large' }` and every other failure into `{ kind: 'gone' }`, as the local host answers a failed read.
- **Z7 · The attention feed's bodies are read by their own shape.** An array is today's snapshot; an object with `items` and `silent` arrays is the listed one; anything else is logged and dropped, as today. A change is read through the `attention.changed` schema either way. Nothing is inferred from the capability lists at read time: the link moves a subscription across channels by itself, and the endpoint's rule already ties the shape to the channel.
- **Z8 · Notify once per question (the owner's ruling, 2026-11-30: "Notify once per question").** `RemoteMachineAttention` gains `silent`, the ids the machine holds silent among the items held (a snapshot's replace it whole; a change's replace its wire group's). The app keeps, per machine and across its own restarts, the sheet questions it has accounted for, keyed by the question's identity (`questionOfItem`: engine session and question id), not the item's id. An unmet sheet item of another machine is met quietly (met, its call counted as told, no notice, its question added to the set) when the snapshot is restoring (the app's quiet period, as today), or its question is in the machine's set, or the app has no record of the machine yet (this build's first contact with it) and the machine holds the item silent; every other unmet sheet item is told and its question joins the set, one notice per call as today (`firstOfCall`: a second question of a call already told joins the set untold). The record of a machine exists from first contact, an empty set included, so "nothing remembered" means never contacted. A question does not leave the set when it stops being open: a question id is unique in its session and never reused (the parent's §3, `q<n>`), so a key once accounted for can only ever name that question, and absence proves nothing (a daemon's snapshot can be answered before its sheet service's first scan, and an answer queued hides a question a take-back reopens). The set is bounded by its cap alone, 1000 questions per machine, oldest accounted first out (`REMOTE_QUESTIONS_MAX`); an item already met that reappears open is accounted again, untold. The bound's one cost: a question still open when 1000 newer questions of the same machine have been accounted after it is told again after the app's next restart. A first contact made on a listed snapshot the daemon answers before its sheet service's first scan makes the record empty, and the scan's questions are then told, once per machine (in the tracker). Only a body in the listed shape makes a machine's record: for a machine the app has never had one of, the notifier neither reads nor writes the set, and its items are met as before this child (restored, or told), so a peer that never listed `rl2.sheet` is notified exactly as today. The set is capped per machine, oldest out first, and a machine that leaves the roster drops its record. So a daemon's restart is quiet for questions the app already accounted for, at any age of the app, and a question asked while the app had no channel to the machine raises one notice when the app reconnects, whether or not the daemon started again meanwhile; a take-back on another surface does not tell it again, across the app's restarts too, and a new question, always a fresh id, is told (unless its call was). An item that is not a sheet item keeps the machine's word: restored, or silent, is met quietly. The plan's earlier reading (the machine's silence alone, under which the away question raised no notice after a daemon restart) was replaced by this ruling before M1 closed.
- **Z9 · A sheet item of another machine is said under the row the app can open.** For a body in the listed shape, each sheet item (`questionOfItem(item.id)`) is placed by this table, and every other item stays in its wire group:

  | the org's rows and the app's lanes say | the item is said under |
  |---|---|
  | a terminal session is listed at the item's engine session (`laneOf(machine, engineSession) === 'A'`) | that engine session id, its `appSessionId` rewritten to it |
  | else a MAWS-run session is listed at the wire group's app session (`laneOf(machine, app) === 'B'`), or the app holds a lane open for it (`holds(machine, app)`) | the wire group's app session, as sent |
  | neither | nothing yet: the item is held back, with its silence, and placed when the rows next change |

  A body in today's shape is not touched: its items stay in their wire groups, held back never. A held item is not hidden from the notifier's memory: the part exposes the held items beside the placed ones (`unplaced`, §Q1), and the notifier meets them wherever it meets a machine's items without telling them (Z8's rule: a restoring snapshot, a question in the machine's set, a silent id at first contact), so an item that waited before the app started and is placed after the quiet period raises nothing. A held item that is neither restored nor silent is told when it is placed, which is the case of a session so new that its listing follows its first question by a moment. The reason for the first row is that the machine names a terminal session's item by its index's app session, an id no listing carries; the reason for the last is the composite's rule that the app is shown no row it cannot open, which also keeps a notice from pointing at nothing and the dock's badge from counting a row Needs you does not draw. Held items are in none of `sessions`, the badge, the notices or what the window is told. The order of sessions is the order in which each row first appears in the wire's order. Rewriting the id in the window was weighed and lost: main's notifier titles and navigates by the same row, so main must know it anyway.
- **Z10 · The notifier's call key for another machine's sheet item names the item's engine session**, not the app session it is listed under, so an item that moves between rows (Z9's last row to its first) never tells its call twice. This Mac's key is unchanged.
- **Z18 · Neither minor moves.** `rl2.sheet` and what it gates entered RL2 with C6.1 at minor 19; this child starts listing a name that exists. A peer checks the capability, never the minor, and C6.3 moves the minor for its own capability in the same constant.

**The window**

- **Z11 · In the window's attention store, a mirrored session's list is the mirror's items followed by the feed's.** With Z9 the feed now says sheet items under a terminal session's row, the same address the mirror writes while a page watches the session. Each writer replaces its own part and neither removes the other's: a snapshot without the session's sheet items takes them and leaves the mirror's; the mirror emptied leaves the feed's. Only sheet items can arrive from the feed for such a session.
- **Z12 · The store keeps this Mac's sheets exactly as it does, and another machine's beside them.** `summaries` stays this Mac's alone, so everything that iterates it (the Overview's and the channel's held sets, the tab's count) reads what it reads today. Another machine's summaries are held per machine. Models and memories are keyed by sheet key: the engine session id for this Mac, unchanged, and `addressOf(machine, session)` for another machine, so the same engine session id on two machines is two sheets. An event is applied to the partition of the machine it came from; today's handler, which reads no machine, would apply another machine's change to this Mac.
- **Z13 · Which sheet is a session's, with a summary or without one.** For this Mac's session: as today. For another machine's, the sheet's engine session is, in this order: that of the machine's summary whose `appSessionId` is the id; the id's bare part, where the session is a terminal session (its row is its engine session id); the engine session the window's own record of the session names (`SessionRecord.engineSessionId`), where it holds one; else none. The last two need no summary, and must not: the machine lists only sheets with something on them, so a session whose questions are all closed has no summary, and its transcript's rows still read their answers. The summary, where there is one, gives `live`, `unreadable` and the counts; its absence means none of the three is known and nothing waits. The caller hands the selector what it knows of the session (whether it is a terminal session, and its record's engine session); the transcript's row gets both from the transcript's context, which the app's panes fill, so the row imports nothing new and desk-web's bundle of it is unchanged. A row is overlaid from the sheet its app session names now, as a row of this Mac's session is. So after a `/clear`, a row of the older conversation left on screen can read the new conversation's entry for the same question id where that entry names no call (a closed entry names none): C3's behaviour for a session of this Mac, kept the same here and logged in the tracker, not repaired in this child. Binding a row to the engine session of the transcript it was drawn from was weighed and left: it would change the local path too, which is C3's.
- **Z14 · A remote sheet is read as pages, then one lookup.** A read asks page 0, takes it with `takePage`, asks the pages it lacks, and starts again from page 0 when a page names another cut, at most three times in one read; a read that never holds a whole cut leaves what is shown, and the next change reads again. With the whole view it asks one lookup: the keys of the memory's acts and of its held Send, and the question ids the watchers named that the view lists nowhere, each list in chunks of `SHEET_LOOKUP_MAX`; then `modelOfView(whole, known)`. A name answered too large is final and not asked again: such a key leaves its act as it stands, and such a question id is drawn by the transcript's row with the composite's sentence where the line's word stands (as "revised below" stands), saying neither answered, dismissed nor withdrawn: the lookup gave the id alone, and every kind of closing can be that large. Reads of one session are counted as today's are, and an answer is applied only when no later read of that session was. A watcher that names an id not yet asked makes a lookup alone.
- **Z15 · The window's remote host** says `by: 'maws'`, mints keys as the local one does, sends and fetches at the session's machine, opens a link as the local one does, and has no `saveImage` and no `openFile` (the composite's section 5).
- **Z16 · `openSheet` opens another machine's session's sheet where that machine's roster entry lists `rl2.sheet`, and returns as today where it does not.** The "+" menu is unchanged.
- **Z17 · Words.** One sentence is added to `SHEET_WORDS`: `unavailableOn: (machine: string) => \`Answers cannot be sent from here: sminos was not found on ${machine}.\``, drawn in place of Send when a remote view's door is known and not available; today's `unavailable` names "this Mac". A put the machine refused reads, after the sheet's own "Not sent: ", the reason `refusalWords` gives that refusal (`src/shared/ipc/remote-unavailable.ts`; its reason part is exported for this if it is not), so no new sentence is written for a refusal. Both are the owner's to see at recomposition.
- **Z21 · The Overview's and the channel's held sets stay this Mac's.** `selectSheetsHeld` and `heldSheets` iterate `summaries`, which Z12 leaves alone. A sheet drawn in place (`SheetInPlace`) reads the same hook as the side sheet, so it draws another machine's sheet wherever such a card is drawn already; this child designs and proves nothing more there.

**Proof**

- **Z19 · The acceptance cases are appended to `e2e/remote.spec.ts`.** The scene's openers are functions of that file; a file of their own would mean moving them out of a spec other branches edit. What the group can and cannot show is fixed here, so no case passes for the wrong reason:
  - Every case checks its own fixture on B before it asserts anything of A: through B's own socket (`b.request`), that B's index binds the engine session, that B's `attention.list` holds the item the case starts from, and, after a restart, that the fake sminos has restated its sessions. A case that cannot set its scene fails; a skip is never evidence.
  - The door on B is the stand-in, which appends and applies nothing, and the endpoint acknowledges an act before the door runs. So "a Send resent after a dropped link is applied once" (B3) is shown as four facts, none of which the group can fake: an act never acknowledged is sealed again under its operation id, and never to a peer without the name (M2, on the link's own table); an operation replayed under its id is answered from the machine's ledger and does not reach the door (C6.1's A7); a Send whose answer was lost with the link is settled by the link, with one run of the door and no second press (case 3, which shows the outcome and not which of the two paths ran); a Send the person sends again carries the same keys (case 4). That the session's step applies a key once was shown live against the real door for a terminal session (C6.1's A17) and is seen again at recomposition. A lost acknowledgement is not staged in the group: a cut cannot be placed between two messages of one channel.
  - For a MAWS-run session the group shows the answer appended to the session's record. Its delivery to the running agent is the parent's C5's, which has not landed; the composite's edge says so, and that check stays open until recomposition.
  - B6 waits out the app's quiet period by the clock (about half a minute in one case); no switch is added to shorten it.
  - A sheet question raises a notice only while the app is focused, so the restart case brings A's window to the front and holds two positive controls (a question added while B runs is told, before the restart and after it). If the lane cannot focus a window, the controls fail, and the case is then reported as unprovable there and not weakened: B6 rests on M1's unit proof and the recomposition.
- **Z20 · No live run in this plan.** The one stand-in between the app and a real answer is the door, and the real door behind this same act was run by C6.1's M4. What is left unseen is the owner's two Macs and a real phone-free reading of the built screens, which is the composite's recomposition. A scratch-home run on a second Mac would add an Electron build there and prove nothing the group does not.

## Interfaces and Dependencies

Each section names the milestone that builds it. A later milestone consumes a name only from an earlier one.

### §Q1 · The attention feed in main (M1)

`src/main/machines/remote/capabilities.ts`: `DEVICE_CAPABILITIES` gains `'rl2.sheet'`, with a note of what this device now reads for it (the attention feed's bodies with their silent ids, the `sheet` feed); the name leaves `EndpointCapability`. `sheetOffered` stays the one predicate.

`src/main/lane-b/remote-attention.ts`:

    export interface RemoteMachineAttention { /* as today, and: */
      readonly silent: ReadonlySet<string>;            // bare ids the machine holds silent, of the items in `sessions` and in `unplaced`
      readonly unplaced: readonly AttentionItem[];     // Z9's held items: counted nowhere, told nowhere, met by the notifier
    }
    export interface RemoteAttentionDeps { /* as today, and: */
      laneOf(machine: MachineRef, session: string): 'A' | 'B' | null;   // the org's listed row's lane
      holds(machine: MachineRef, app: string): boolean;                 // this app holds a lane open for that app session
    }
    export interface RemoteAttention { /* as today, and: */ rowsChanged(): void }   // the org's rows or the app's lanes moved: place again
    /** Z9's table for one item of a body in the listed shape. null: held back. */
    export function rowOfItem(item: AttentionItem, group: string, placed: { laneOf(session: string): 'A' | 'B' | null; holds(app: string): boolean }): string | null;

The part keeps what the feed sent (wire groups, their order, the silent ids, and which shape the opening's snapshot had) and derives from it what it says: `sessions` by row, `silent`, the `remote.attention` it emits, and an `attention.changed` from the machine for each row whose list differs from what was last said. A wire change, a snapshot and `rowsChanged()` all go through that one derivation, so a held item that gains a row is said, and an item that changes rows is taken from the one and given to the other, in that order. `lane-b/remote.ts` hands in `laneOf` and `holds` and calls `rowsChanged()` from `refresh()` and when a lane opens or closes. While the streams speak for a machine (`fed` false) nothing here changes: `silent` is empty and no item is placed.

`src/main/attention/notifier.ts`, `onRemote`: an unmet item is met quietly by Z8's rule, decided in one predicate (`metQuietly`), its call added to `calls` if it is a sheet item, and not told; the set of accounted-for sheet questions is persisted per machine (Z8); the machine's `unplaced` items are walked with its placed ones for meeting alone (Z8's rule meets them; nothing else does, and none is ever told or counted while unplaced); `callOf` for another machine's sheet item keys on the item's engine session (Z10). Nothing else of the notifier changes.

`src/renderer/src/stores/attention.ts`: Z11, inside the partition's writers (`replace`, `applyChanged`, `applyMirrored`).

### §Q2 · The link's gate (M2)

`src/main/machines/remote/subs.ts`: `MachineFeedRequest` gains `{ feed: 'sheet' }` (no project, no session), and the table's `gated` map names it with `rl2.sheet`, so on a channel whose listing lacks the name the subscription ends `not-offered` and nothing is sent, at its first opening and at every resend. `src/shared/ipc/remote-unavailable.ts`: `REMOTE_NEEDS` gains `sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.put` and `sheet.list`, each `'rl2.sheet'`. `src/endpoint/offers.ts`: `SHEET_ENDPOINT_ONLY` is removed, with its case in `test/lane-b/offer-coverage.test.ts`; the suite's two older cases then hold the five names like any other.

### §Q3 · Main's sheet adapter, `src/main/lane-b/remote-sheet.ts` (M2)

    export const SHEET_OVER_LINK: ReadonlySet<CommandName>;   // the five names; lane B's `handles` takes them
    export interface RemoteSheets {
      dispatch(link: RemoteLink, name: CommandName, input: unknown): Promise<CommandResult<CommandName>>;
      stop(): void;
    }
    export function createRemoteSheets(deps: {
      remote(machine: MachineRef): RemoteLink | null;
      onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
      emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;   // emitFrom
      bounded(handle: ActHandle, deadline: number): Promise<ActOutcome | null>;                  // lane B's pending bound; null: past it
      timing: Pick<RemoteLaneBTiming, 'sendPendingMs'> & Partial<Pick<RemoteCheckoutTiming, 'feedRetryMs'>>;
      log(line: string): void;
    }): RemoteSheets;
    // the pure readers, exported for the adapter's tests and the contract test
    export function readSheetSnapshot(value: unknown): SheetSummary[] | null;                        // `{ sessions: SheetSummary[] }`, each summary read on its own
    export function readSheetChange(body: unknown): { session: string; summary: SheetSummary | null } | null;
    export function putResultOf(machine: string, outcome: ActOutcome | null): SheetPutResult;        // null: the pending bound passed
    export function bodyResultOf(machine: string, output: unknown): CommandResult<'sheet.body'>;     // Z6

The exact signature of `bounded` is lane B's own; the adapter takes whatever `remote.ts` gives its other parts.

What each name is answered with:

| name | the channel's listing holds `rl2.sheet` | no channel, or the listing lacks it |
|---|---|---|
| `sheet.view`, `sheet.lookup` | the call, `oneChannel`, its output read with the registry's codec (`callOverLink`) | `host_unavailable`, saying the machine is not reachable or does not serve question sheets; nothing is sent |
| `sheet.body` | the call, `oneChannel`, read by `bodyResultOf` | the same |
| `sheet.put` | the act of Z5, answered by `putResultOf` | with no channel, the act is made all the same and the link holds it for its minute (today's "Not sent" path); with a channel whose listing lacks the name, `{ ok: false, why: 'refused', message }` and no act |
| `sheet.list` | `{ sessions: <what the feed holds for the machine>, door: { known: false } }`, no call | `{ sessions: [], door: { known: false } }` |

`putResultOf`:

| the act's outcome | the answer |
|---|---|
| `done`, its result a `SheetPutResult` (`SheetPutResultSchema`) | that result |
| `done` with any other result | `{ ok: false, why: 'failed', message }` |
| `refused` with `grade`, `class`, `read-only`, `not-offered`, `malformed` or `too-large` | `{ ok: false, why: 'refused', message: <the reason, Z17> }`: nothing ran, and the same lines would be refused again |
| any other `refused` (`offline`, `step-up-cancelled`, `stale`, `unavailable`, …), `not-sent`, `failed`, `unknown`, and the pending bound | `{ ok: false, why: 'failed', message: <the reason alone: for a `refused` outcome the reason `refusalReason` gives it; for `not-sent`, that the machine never received it; else the words `outcomeAsResult` or `pendingResult` gives that outcome; no word this adapter writes begins "Not sent" (a `failed` outcome forwards the machine's own error message, and no producer of one writes that prefix today)> }`: the lines are held to be sent again. The window draws a failed Send's message under its own "Not sent." (`memory.ts`'s `settle`), so a message that began "Not sent: " would say it twice |

An act past the pending bound is not abandoned: the link goes on querying it, its late outcome is logged and changes nothing, and what became of its lines reaches the window through the lookup of their keys.

**The feed.** One `sub { feed: 'sheet' }` per link, opened and reopened as the attention part opens its feed (the link `up`, a channel current, `REOPENS` and the doubling backoff for `unavailable`, `behind` at once, any other end taken as no feed on this channel until the listing changes). The link's table does the capability gate (§Q2); the adapter asks nothing before it subscribes.

| it hears | it does |
|---|---|
| a snapshot | holds its summaries in place of what it held; says each as `sheet.changed { session, summary }` from the machine, in the snapshot's order, then `{ session, summary: null }` for each session it held before that the snapshot does not name |
| a change | holds or drops that session's summary; says it |
| an `omitted` snapshot or change, or a body that does not read | logs it and reopens the feed, so the next snapshot restates the machine |
| the link down, or the feed ended `unavailable` or `behind` (it is opened again) | keeps what it holds and says nothing: the window shows the sheets as last known |
| the feed ended `not-offered`: the current channel's endpoint does not serve the sheet (an older build, or the name withheld) | says `summary: null` for every session it held and holds none, as for a machine that left; the next channel whose listing holds the name starts from its snapshot |
| the feed ended any other way | logs it, keeps what it holds, and asks again when the listing changes |
| the machine left the roster | says `summary: null` for every session it held and forgets the machine |

A summary's `appSessionId` is sent bare and lifted to the machine's address by the IPC boundary, as every event's is. `sheet.changed` stays a client event in `src/main/machines/link-surface.ts` (no profile's `mawsd` relays it); its note there is corrected to say that main's adapter emits it for an RL2 machine.

### §Q4 · The window's store, `src/renderer/src/stores/sheet.ts` (M3)

    export interface SheetsState { /* `summaries`, `models`, `door`, `memories` as today (Z12), and: */
      remote: ReadonlyMap<MachineRef, ReadonlyMap<string, SheetSummary>>;      // another machine's summaries, by engine session id
      views: ReadonlyMap<string, { tooLarge: SheetTooLarge; door: DoorState }>; // by sheet key, for another machine's watched sessions
    }
    export const sheetKey: (machine: MachineRef, session: string, local: MachineRef) => string;           // Z12
    export function listSheets(machine: MachineRef): void;                                                // another machine, at a new generation of its link
    export function forgetSheets(machine: MachineRef): void;                                              // a machine that left the roster
    export function watchSheet(key: string, ids?: readonly string[], client?: MawsBridge | null): () => void;   // `ids`: the questions whose closing this watcher reads (Z14)
    export const selectSheetSummary: (state, key: string | null) => SheetSummary | null;
    export const selectSheetSession: (state, appSessionId: AppSessionId, known?: { terminal: boolean; engineSession: string | null }) => string | null;   // Z13: a sheet key
    // selectSheetModel, selectSheetMemory, updateSheetMemory: by sheet key

`connectSheets` hears `sheet.changed` with its source: this Mac's goes where it goes today; another machine's summary replaces that machine's and the session is read again if it is watched. Another machine's `summary: null` is the machine saying the sheet is gone from this member's view or from its list (a share removed, a record removed, or a drained sheet at the next snapshot), so it drops the session's summary, its model, its view, what its lookups answered and its memory, and outdates every read of it in flight; a watched session is then read afresh, and what that read answers is all that is shown: a refusal leaves no sheet and no Send, and a drained record's rows get their receipts from the fresh lookup. `listSheets(machine)` invokes `sheet.list` at the machine under the same order `connectSheets` keeps for this Mac (changes heard while the list is out are laid over it), and reads every watched session of that machine again. Whether a machine serves the sheet is followed by its entry's own listing at every word of the roster, not by its generation: the link can change channels, and so peers and listings, inside one generation (`takeRoster` skips an unchanged generation today). `src/renderer/src/ipc/events.ts` calls `listSheets` when an up machine's entry lists `rl2.sheet` and either its generation is new or it did not list the name at the roster's last word, and calls `forgetSheets` for a machine that left and for an up machine whose entry stops listing the name. `forgetSheets` also outdates every read of that machine in flight (a count per machine beside the count per session), so an answer from the channel before lands nowhere, a session with no summary included. A machine up without the name is never asked.

What a machine's sheets in the window go through, so that no transition is left to chance:

| the machine | its summaries, models and views | a mounted sheet of it | a read of it in flight |
|---|---|---|---|
| link down, or reconnecting | kept as last known | drawn as it was; a Send is held by the link and reads failed after its minute | its failure keeps what is shown |
| up again, serving the sheet | listed again; every watched session read again | redrawn from the new read; drafts kept by `reconcile`'s rule | an answer older than a later read is dropped (the count) |
| up, and its listing stops naming the sheet (at a new generation or within one); or its feed said every session gone | dropped, memories with them (a draft typed for a machine that no longer serves its sheet is lost, which is said in the tracker) | draws no sheet (`shown: 'none'`), so no Send | its answer is dropped: the partition it was for is gone |
| left the roster | dropped | the same | the same |
| serving, and says one session `null` | that session's alone are dropped; every other session's stand | draws what the fresh read answers, and no sheet where it is refused | an answer asked before the null is dropped | A view read that failed for want of an answer (no channel, a timeout, the link down) keeps what the store holds, as a failed `sheet.read` does; one the machine refused (the refusal's code is in the error's `issues.refusal`: `grade`, `not-offered`) is a null model. A view whose `exists` is false is a null model.

The store still imports no IPC client: its client is the one `connectSheets` was given.

### §Q5 · The side sheet, the host, the row and the waiting card (M3)

- `src/renderer/src/tools/sheet/host.ts`: `appSheetHost(appSessionId)` answers the local host for a session of this Mac and Z15's for another machine's, deciding by the id's machine. The remote `send` invokes `sheet.put` at the machine and answers its value, or `{ ok: false, why: 'failed', message }` for an invoke that failed; `body` is Z6's.
- `src/renderer/src/tools/sheet/use-session-sheet.ts`: `SessionSheetState`'s `sheet` member gains `tooLarge?: SheetTooLarge`. For another machine's session, `unavailable` is `SHEET_WORDS.unavailableOn(<the machine's name in the roster>)` when its view's door is known and not available, `live` and `unreadable` are its summary's (not known, and false, where it has none), and the model, the memory and the watch go by its sheet key, found by Z13 with what the sessions' store says of the session (a listed terminal row or a lane A state; its record's engine session). `SheetTool.tsx` and `SheetInPlace.tsx` pass `tooLarge` to `SessionSheet`.
- `src/renderer/src/tools/sheet/SheetTool.tsx`: `openSheet` by Z16; the tab's count reads the session's summary through Z13.
- `src/renderer/src/transcript/view/rows/SheetRow.tsx`: the row finds its sheet by Z13 with what the transcript's context says of the session, watches with the ids of its lines that are in place and carry no outcome of their own, and draws a line whose id the lookup answered too large as Z14 says. `src/renderer/src/transcript/view/context.tsx`: the context gains what Z13's selector is handed (whether the session is a terminal session, and its record's engine session), filled by the app's panes and absent elsewhere. `src/renderer/src/request-card/WaitingCard.tsx` reads the asker's name from the same store, unchanged but for the key.

### §Q6 · What C6.2 consumes of C6.1, by name

`sheetOffered` (`src/main/machines/remote/capabilities.ts`); `SheetViewPageSchema`, `SheetLookupSchema`, `RemoteSheetBodySchema`, `takePage`, `modelOfView`, `SheetTooLarge`, `SHEET_LOOKUP_MAX`, `NEUTRAL_DOOR` (`src/shared/sheet/view.ts`); `SheetSummarySchema`, `SheetPutResultSchema` (`src/shared/sheet/model.ts`); `questionOfItem` (`src/shared/attention/sheet-item.ts`); the feed's bodies as `src/endpoint/sheet-feed.ts` sends them (`{ sessions: SheetSummary[] }`, `{ session, summary | null }`) and the attention feed's as `src/endpoint/attention-feed.ts` sends them where both listed (`{ items, silent }`, `{ appSessionId, items, silent }`); the suites' world `test/endpoint/sheet-world.ts` and client `test/support/sheet-device.ts`; the endpoint's switch `MAWS_E2E_ENDPOINT_WITHOUT`.

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves. "Both kinds" means the clause's cases run for a terminal session and for a MAWS-run session. B7 and B8 are not sentences of the child's acceptance: B7 is the composite's §3 ("a terminal session's items reach another machine's app from C6.2 on") with its section 5 ("the waiting card draws from the store"), and B8 is Y2 on this surface.

| clause | what it says | proven in |
|---|---|---|
| B1 | the side sheet opens for a session on another machine and shows its questions (both kinds) | M3 (the store and the tool), M4 (the group) |
| B2 | an answer sent there reaches the record (both kinds) | M2 (the act), M4. For a MAWS-run session the record is where this child's proof ends: delivery to its agent is the parent's C5's and stays open until recomposition |
| B3 | a Send resent after a dropped link is applied once | Z19's four facts: M2 (the act sealed again under its operation id), C6.1's A7 (the ledger answers a replay), M4's cases 3 and 4; the step's own once is C6.1's A17 |
| B4 | a transcript row reads a closed question's answer through the lookup | M3, M4 |
| B5 | a machine whose endpoint does not list `rl2.sheet` shows today's behaviour and is asked nothing of the sheet | M1 (today's bodies read as today), M2 (the gate, on every channel), M4 (the group; the peer build older than the feed's name) |
| B6 | a sheet question of another machine raises one notice, once: a remote daemon's restart raises none for questions the app already accounted for, also when the app has run for longer than its quiet period, and a question asked while the app had no channel raises one when it reconnects (Z8, the owner's ruling of 2026-11-30) | M1 (its first test fails before the change), M4 |
| B7 | a terminal session's question on another machine is on that session's row in Needs you, and its waiting card lists it | M1, M3, M4 |
| B8 | a body too large and an item too large draw their sentence in the app, and a Send leaves a stub out | M3 |

## Plan of Work

Four milestones. M1 makes the app a device that lists `rl2.sheet` and reads what such a device is sent. M2 carries the sheet's requests and its feed. M3 draws it. M4 is the acceptance.

### M1 — The attention feed as a device that lists `rl2.sheet` is sent it

**At its end.** The app lists `rl2.sheet`. Against an endpoint that lists it too, the app reads the attention feed's snapshot and changes with their silent ids, raises one notice per sheet question across the app's restarts and the machine's (Z8), none for a question already accounted for whenever the snapshot arrives, and shows a terminal session's "Question waiting" on that session's row. Choosing it opens the session and no sheet yet (the guard is M3's). Against any other endpoint nothing differs.

**Touches.** `src/main/machines/remote/capabilities.ts`; `src/main/lane-b/remote-attention.ts` and its test; `src/main/lane-b/remote.ts` (the two dependencies handed in, `rowsChanged()` called); `src/main/attention/notifier.ts` and its test; `src/renderer/src/stores/attention.ts` and its test; `test/lane-b/offer-coverage.test.ts` (its expectation that `DEVICE_CAPABILITIES` holds no `rl2.sheet` turns); whatever pins the device's capability list (found by the gate; each moves by the name alone); `e2e/cross-build.spec.ts` (one case added, below).

**Interfaces.** Exposes §Q1. Consumes §Q6's attention bodies and `questionOfItem`.

**Decisions.** Z7 to Z11 and Z18. Beyond them:

- The first test written is B6's, in `notifier.test.ts`, against the code as it stands: the notifier's clock is moved past the app's quiet period, a machine's first snapshot then arrives holding one waiting sheet question that the machine holds silent, and no notice is raised (under Z8 as ruled, the case of a first contact with the machine). It fails before the change (the notifier knows no silence for another machine) and passes after; the red run is a gate's, on a commit holding the test alone.
- **The older machine has a case of its own in the two-build group**, since U6f's case with the peer as machine B skips for the peers this child needs. Added to `e2e/cross-build.spec.ts`, built as that case builds its scene (`startRemoteScene` with `b.buildRoot`): it runs when the peer's `apps/org-protocol/src/messages.ts` does not name the `sheet` feed and skips, saying so, only for a peer that names it; a B that does not start fails it. B's session holds a pending permission. The case shows that this build's app, which lists `rl2.sheet`, holds its link to B: B's entry in A's roster is `up`, A's Needs you draws B's permission (the attention feed opened and was read in today's shape), and for 20 s after that the entry's generation does not move and B's log gains no line of a closed or malformed channel. At M1 it holds the handshake and the reader; from M2 on it is the proof that the app asks an older endpoint for no feed it does not know.
- `remote-attention.test.ts` and `notifier.test.ts` keep every existing case unedited; their stand-ins gain the two dependencies and the `silent` member with empty answers.
- A machine's first snapshot within the app's quiet period is still restored whole, whatever its silent ids say: Z8's rules are an "or".

**Does not touch.** `src/endpoint/`; `apps/`; the sheet store and the sheet tool; `subs.ts` and `REMOTE_NEEDS` (M2); the notifier's `post`, its badge rule and this Mac's `onAttention`.

**Proves.** B6 and B7 at main, B5 for the attention feed. Its tests also pin:

- The reader: a listed snapshot's items and silent ids are held; a change's `silent` replaces its wire group's and no other's; an array is read as today and holds no silence; a value of neither shape is logged and dropped; an `omitted` body ends the feed on that channel as today.
- Z9's table, row by row: a terminal session listed at the item's engine session; a MAWS-run session listed at the group's app session; a session the app holds open and no listing names; neither, then the rows change and the item is said once, under its row, with its silence.
- Held items and the app's quiet period: a first snapshot within the quiet period holds an item the machine does not hold silent and no row places; the row arrives after the quiet period; the item is said under its row and no notice is raised. The same item arriving in a change after the quiet period, held and then placed, raises one notice at its placing. A held item is in no badge count and in nothing said to the window. A wire group that holds a broker item and a sheet item keeps the broker item in the group whatever the sheet item's row. A body in today's shape places nothing and holds nothing back.
- The order: three sessions whose earliest items are not in id order arrive in the wire's order and are held, said and walked in it, one of them a rewritten row.
- A row that moves: an item said under its wire group, then listed as a terminal session's, is taken from the first row and given to the second, and no notice is raised for it a second time (Z10: a second question of the same call, arriving after the move, raises none either).
- The notifier: at a first contact an unmet silent item raises nothing and its call is counted; a later question of another call, not silent, raises one notice; a snapshot after a daemon's restart that restates two met items, all silent, raises nothing, past the quiet period; the away case: a question asked while the app had no channel, found silent at the daemon's first scan, raises exactly one notice at reconnect, and none after the app restarts (a fresh notifier over the same persisted set) or the daemon reloads again; questions met quietly at first contact are not told after a later restart; a new question of the same session (a fresh id) is told; a listed snapshot taken before the daemon's sheet scan, which lacks a question already accounted for, followed by the scan's change that holds it silent, tells nothing; a question hidden by a queued answer, then the app restarted, then the answer taken back, tells nothing; a non-sheet item's silence is unchanged; today's shape past the quiet period raises as today.
- The badge counts a placed sheet item's session and not a held one's.
- The window's attention store (Z11): the mirror's items and the feed's sheet items under one address are both in the session's list, the mirror's first; the mirror emptied leaves the feed's; a snapshot without them leaves the mirror's; a machine with no mirror reads as today, every existing case unedited.

**Nothing in use changes, shown by:** the existing cases of the three suites unedited; `e2e:remote` green (the app, now listing the name, against this tree's endpoint: its Needs you, its notices and its answers over a link); `e2e:cross-build` against the older peer green with this milestone's case run, not skipped (an app that lists the name against a daemon that has never heard of it; the group's other cases put that build's app against this daemon).

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a`; and `e2e:cross-build` against the peer `ad9b85fb6`.

**As built (M1).**

- Z8's rule is one predicate, `metQuietly(held, item, restoring, first, tracked)` in `startNotifier` (`src/main/attention/notifier.ts`), called for the placed items and the unplaced ones: the one place that records an unmet remote item as met quietly (a held item is also not told while held, and a question of a call already told is not told; neither is Z8's rule). The accounted-for set is `RemoteQuestions` (`openRemoteQuestions`, `src/main/attention/remote-questions.ts`), written whole to `attention/remote-questions.json` under the app's user data with `atomicWriteFileSync`, as the browser's tabs file is (a layout key would have been a wire change); `REMOTE_QUESTIONS_MAX` is 1000 per machine, oldest out first. `RemoteMachineAttention` also carries `listed`, the opening's shape: only a listed body makes a machine's record; a machine with no record is met as before this child, and one with a record that later sends today's shape keeps its set. After the branch review the set prunes nothing on absence: the cap alone bounds it (Z8). An item already met that reappears open joins the set again, untold.
- `holds(machine, app)` is "lane B holds that app session's lane open" (`lane.open`); `rowsChanged()` is called from `refresh()` and at every open and close of a lane, a lane a send kept after its tab closed reopening included.
- `rowOfItem` returns the wire group for an item that is not a sheet item, so one derivation treats every item alike; `null` still means held back.
- A change in the listed shape is said only for the rows whose list moved; a change in today's shape is said every time, as before. A change that moves only held items is told to the notifier as a `held` change (`RemoteAttentionChange`), so it meets them by Z8's rule. When an item changes rows, every row's removals are written to the window before any row's additions, and the notifier hears each row once, after its final list.
- The window store's partition keeps the feed's part for every session (`Partition.feed`), not only mirrored ones, so a session mirrored later keeps what the feed wrote.
- **A device that lists `rl2.sheet` is fed from `attention.snapshot`, not `attention.list`.** Where both sides list, the endpoint reads the machine's `attention.snapshot`; a stand-in machine that registers `attention.list` alone starves a listing device's feed. `test/lane-b/remote.test.ts`'s stand-in (`machineAttention`) now answers both, no case edited. Every e2e scene's B is a real `mawsd`, whose attention service registers both.
- The two-build case is `e2e/cross-build.spec.ts` "(the sheet's capability, the peer as that machine)". The peer's endpoint logs nothing when a channel closes, so the case reads A's main log for B's ref beside B's log; the generation held for 20 s is its main evidence. Run against `ad9b85fb6` it ran and passed (run 46350169205).

### M2 — The sheet over a machine link

**At its end.** The window's five commands, invoked at another machine, are answered through that machine's endpoint: a page of a view, a lookup, a body, a put with its fate, and the list. Main follows the machine's `sheet` feed and says each change to the window. An endpoint that does not list `rl2.sheet` is sent none of it on any channel. Nothing in the window asks yet, and the window's store, which is still this Mac's alone, takes nothing from another machine's `sheet.changed`.

**Touches.** New: `src/main/lane-b/remote-sheet.ts` and its test; `test/lane-b/sheet-wire.test.ts`. Changed: `src/main/lane-b/remote.ts` (the part made, `handles`, the dispatch, `stop`); `src/main/machines/remote/subs.ts` and its test; `src/main/machines/remote/acts.test.ts` (cases added); `src/renderer/src/stores/sheet.ts` and its test (the guard below, nothing more); `src/shared/ipc/remote-unavailable.ts`; `src/main/machines/link-surface.ts` (a note); `src/endpoint/offers.ts` (`SHEET_ENDPOINT_ONLY` removed) and `test/lane-b/offer-coverage.test.ts` (its case removed; the case on the manager's path kept for the names that stay refused there).

**Interfaces.** Exposes §Q2 and §Q3. Consumes §Q6, and M1's listing of the capability (the endpoint serves the feed only where both sides listed).

**Decisions.** Z1 to Z6. Beyond them:

- `remote-sheet.test.ts` runs the adapter on `test/lane-b/fake-link.ts`'s link, as the other parts' tests do.
- `test/lane-b/sheet-wire.test.ts` is the consumer's hold on Y1, since C6.3 edits the endpoint beside this child: over C6.1's `sheet-world.ts` and a `SheetDevice`, it takes what the real endpoint answers (a page, a lookup, a body and a body over the bound, the `sheet` feed's snapshot and a change, a put's `done`, a put refused `grade`, and, on a channel where both listed, the attention feed's snapshot and a change) and hands each to the reader this child reads it with (`SheetViewPageSchema`, `SheetLookupSchema`, `bodyResultOf`, `readSheetSnapshot`, `readSheetChange`, `putResultOf`, and M1's reader of the attention bodies, exported for it). Every case dials its own channel and ends within 10 s of its last message, and none waits on an idle channel: the client answers no ping.
- A put's `message` for a refusal is the reason alone (Z17): the sheet's note already says "Not sent: ".
- **The window's store is guarded in this milestone, before main says anything.** `connectSheets` applies every `sheet.changed` it hears today, whatever machine it came from, so the first snapshot main says for another machine would write that machine's summaries among this Mac's, and its `summary: null` for an engine session id this Mac also holds would drop this Mac's summary and the drafts in its memory. So M2 makes the handler ignore an event that is not this Mac's (one comparison with the event's source); M3 replaces the guard with the partition.
- The link's tests distinguish what was made from what was sent: `test/lane-b/fake-link.ts` counts an act when it is made, and a put made with no channel is one act held and nothing transmitted.

**Does not touch.** `src/endpoint/` beyond the one constant; `apps/org-protocol/`; `dispatch.ts` (the manager's path keeps refusing every sheet name it is handed); the window beyond the store's one guard.

**Proves.** B2 and B3 at main, B5 for the sheet. Its tests also pin:

- The gate, on a channel whose listing lacks `rl2.sheet`: for each of the five names and for the feed, nothing is transmitted (no call, no act made, no `sheet` sub sent) and each name is answered as §Q3's second column says. With no channel: no call and no sub is transmitted, the four reads are answered as that column says, and a put is one act made and held, nothing transmitted; when its first channel's listing lacks the name it ends `not-offered` unsent and the put answers `refused`; when that channel's listing holds the name it is sent there.
- The window's guard: another machine's `sheet.changed`, a summary and a null for an engine session id this Mac holds, moves nothing of the store: this Mac's summary and its memory with a draft stand.
- The act on the link's own table (`acts.test.ts`), as the adapter builds it: sent and never acknowledged when its channel is lost, it is sealed again on the next channel under the same operation id; on a next channel whose listing lacks `rl2.sheet` it is not sent; acknowledged before the loss, it is queried and not sent again.
- The link's table: a `sheet` subscription kept across channels is sent on a channel whose listing holds the name and not on the next whose listing lacks it, where it ends `not-offered`; a later channel that holds the name is asked again by the adapter's reopening.
- Each call goes `oneChannel`; a call whose channel ends under it fails and is not carried to the next.
- The act as built: its action, its args, `executor: 'machine'`, `requires: 'rl2.sheet'`, no `session`, no `context`, no `requestDigest`; the lines unchanged, keys included.
- `putResultOf`, row by row; the pending bound answers `failed` and the act is still held by the link; its late outcome changes no answer.
- The same lines sent again after a `failed` answer are a second act with another operation id and the same keys.
- `bodyResultOf`: a text body is the value; `{ kind: 'too-large' }` is the refusal `too-large`; an output of neither shape is an `internal` error.
- The feed: a snapshot is said session by session; a second snapshot that drops one says it null; a change is said; a body that does not read reopens the feed; `behind` reopens at once and `unavailable` on the backoff, both keeping what is held; a machine that leaves the roster is said gone; a link down says nothing. A machine that serves the sheet, then returns on a channel whose listing lacks the name, then on one that holds it: every session held is said null at the second, `sheet.list` answers none there, and the third starts from its snapshot.
- `sheet.list` answers what the feed holds and sends nothing.
- `sheet.read`, `sheet.upload` and `sheet.session` at another machine are refused before the link, whatever the listing.
- The offer-coverage suite's two older cases hold with the five names in them, and `REMOTE_NEEDS` names each with a capability the endpoint lists.

**Nothing in use changes, shown by:** every other case of `test/lane-b/` and of `src/main/machines/remote/` unedited; `e2e:remote` green; `e2e:cross-build` green against the older peer, whose endpoint would close the channel on the feed's name.

**Gate.** Class 1a, `e2e:remote`; and `e2e:cross-build` against the peer `ad9b85fb6`.

**As built (M2)** (what M3 consumes):

- A read that is not sent (no channel, or a listing without `rl2.sheet`) answers `host_unavailable` with no `issues.refusal`. A read the machine refused goes through `refusalError` (`dispatch.ts`): `offline`, `unavailable` and `timeout`, and a refusal whose code is an IPC error code, carry no `issues.refusal`; any other refusal code (`grade`, `not-offered`, `class`, …) is `internal` with it. `sheet.body` over the bound is `internal` with `{ refusal: 'too-large' }` (Z6). §Q4's rule reads these: an error without `issues.refusal` keeps what is shown, one with it is a null model.
- The sheet's five names are dispatched at the top of lane B's `run`, before `REMOTE_NEEDS`' generic refusal. `bounded` is lane B's own (`ActOutcome | 'pending'`); `putResultOf` keeps `null` for the pending bound.
- The feed: a body that does not read, or one too large to carry, reopens the feed on the doubling backoff, not at once, so an unreadable snapshot cannot loop. `not-offered` and any other end keep the feed closed until the channel's listing changes; `not-offered` also says every held session null. A link the roster makes again keeps the held summaries until its own snapshot; only a machine leaving the roster is said gone.
- Exports beside §Q3's: `putActOf` (`remote-sheet.ts`), `SHEET_CAPABILITY` and `refusalReason` (`src/shared/ipc/remote-unavailable.ts`; the latter formerly the private `reasonOf`), and M1's attention readers (`remote-attention.ts`). `test/endpoint/sheet-world.ts` gains opt-in `feeds`, `bus` and a `capabilities` argument to `open`; `test/lane-b/fake-link.ts` models the link table's gate for the `sheet` feed only.
- The offer-coverage case that replaced the endpoint-only one pins the offered `sheet.*` names exactly; an offer row C6.3 adds under `sheet.` moves that list.
- Two `ci-gate.sh` calls run at once from one worktree made the two-build gate misread this tree's wire; run alone it is green. Run that gate alone.

### M3 — The window: sheets per machine, the side sheet, the row and the waiting card

**At its end.** In the app, a session of another machine whose endpoint lists `rl2.sheet` has its sheet: the side sheet opens from its row's question, shows the questions, takes drafts, sends, shows an answer queued and takes it back; the transcript's row of the call reads what became of each question; the waiting card lists the questions and names a subagent asker. A reference too large to fetch and a question too large to send draw the composite's sentence. A session of this Mac behaves as before in every one of these places.

**Touches.** `src/renderer/src/stores/sheet.ts` and its test; `src/renderer/src/ipc/events.ts`; `src/renderer/src/tools/sheet/host.ts`, `use-session-sheet.ts`, `SheetTool.tsx` and its test, `SheetInPlace.tsx`; `src/renderer/src/transcript/view/rows/SheetRow.tsx` and its test; `src/renderer/src/transcript/view/context.tsx` and the app's panes that fill it; `src/renderer/src/transcript/model/copy.ts` if the row's too-large word is kept with the row's other words; `src/renderer/src/request-card/WaitingCard.tsx` if the key reaches it; `src/renderer/src/sheet/copy.ts` (Z17's sentence); `docs/tech-debt-tracker.md` (the limits Z13 and §Q4 name: a row after a `/clear`, a draft lost when a machine stops serving the sheet); `src/renderer/src/tools/sheet/SheetTool.test.tsx`'s case "opens nothing for another machine's session" is replaced by Z16's two.

**Interfaces.** Exposes §Q4 and §Q5. Consumes M2's five commands and `sheet.changed` from a machine, and M1's rows.

**Decisions.** Z12 to Z17 and Z21. Beyond them:

- The store's tests run on its fake bridge, as `sheet.test.ts` does, with a second machine's events and answers; no test needs a link.
- The existing cases of `sheet.test.ts`, `SessionSheet.test.tsx`, `SheetRow`'s and `WaitingCard`'s tests stay unedited: this Mac's keys and shapes do not move.
- Whether the tab of another machine's terminal session takes the Sheet tool in its side column is read first (it takes the agents tool today). A guard that keeps this one tool out is lifted here, for this tool.

**Does not touch.** Main; the components under `src/renderer/src/sheet/` but `copy.ts`; `selectSheetsHeld`, `heldSheets` and what iterates `summaries` (Z21); the "+" menu; `apps/`.

**Proves.** B1, B4, B7 and B8 in the window. Its tests also pin:

- Partition: another machine's `sheet.changed` moves nothing of this Mac's, and this Mac's nothing of another's; the same engine session id on two machines is two summaries, two models and two memories.
- Z13: a MAWS-run session's address finds its sheet by its summary's `appSessionId`; a terminal session's by its bare id, with a summary and with none; a MAWS-run session with no summary by its record's engine session; with none of the three, none. A session opened cold whose questions are all closed (no summary was ever said for it) reads its view and its lookup, for both kinds, and its row draws the receipts.
- A read (Z14): one page makes a model; two pages make none until both are held, and a memory with a draft on a question of the second page keeps it meanwhile; a page of another cut starts again from page 0; three restarts leave what is shown.
- The lookup: the keys of the memory's acts and of its held Send, and the watchers' ids the view does not list, are asked in chunks of 200; an act the lookup says was accepted is retired by `reconcile`; a name answered too large is not asked again; a watcher that adds an id makes a lookup and no view read.
- A change heard for a watched session reads it again; for an unwatched one it moves the summary alone. `listSheets` lays changes heard meanwhile over its answer and reads the machine's watched sessions again; `forgetSheets` drops the machine's summaries, models and memories.
- A machine up without `rl2.sheet` is never asked: no `sheet.list`, no view, and `openSheet` adds no tool for its session; with the name, `openSheet` adds the tool at the question.
- One session said null while a second of the same machine is shown: the first's model, view and memory go and its mounted sheet draws no questions and no Send once its fresh read is refused `grade`; a read of it asked before the null and answered after lands nowhere; the second is untouched. The same null for a drained record: its row still reads its receipts from the fresh lookup.
- A machine whose entry stops listing `rl2.sheet` with its generation unchanged, a transcript of a session with no summary mounted: the session's model goes, a view answer from before lands nowhere, and nothing is asked until the entry lists the name again, when it is listed and read.
- §Q4's table, row by row, with a sheet mounted and a draft typed: the link down keeps the sheet drawn; the machine up again and serving reads it again and keeps the draft; the machine up again without the name, and main's null for each session, leave no sheet drawn and no Send, and a view answer that arrives after is dropped; serving again, the sheet is listed and read afresh.
- The host: a put's value is answered as it is; a failed invoke is `failed`; a body refused `too-large` is `{ kind: 'too-large' }` and any other failure `{ kind: 'gone' }`; the host has no `saveImage` and no `openFile`, so the card offers no paste and the reference no file control.
- `useSessionSheet` for another machine: `tooLarge` reaches `SessionSheet`, and a Send built beside a stub leaves it out; a door known and not available draws `unavailableOn` with the machine's name; `unreadable` is the summary's.
- The row: a line whose question the view lists reads as today; one closed, known only through the lookup, reads its receipt; one whose closing the lookup answered too large reads the sentence in the word's place and says no kind of closing, for a large answered entry and for a large withdrawn one; a session of this Mac asks no lookup.

**Nothing in use changes, shown by:** the existing cases named above unedited; `e2e:lane-a` and `e2e:transcript` green (this Mac's side sheet, row and waiting card over the changed store).

**Gate.** Class 1a, `e2e:lane-a`, `e2e:transcript`, `e2e:remote`.

**As built (M3)** (what M4 reads):

- The store holds `local`, this Mac's ref, set at connect, so `selectSheetSession` tells another machine's address from this Mac's. `watchSheet(key, ids?, client?)`: `ids` is second, the client third.
- A `sheet.changed` from a machine the store does not hold as serving is ignored, and a watched sheet of such a machine has a null model, so `SheetInPlace` draws its fallback, today's card.
- `listSheets` keeps memories; only main's null for a session (or `forgetSheets`) drops them. A lookup that fails in transport (no `issues.refusal`) keeps what the lookups held before, and a fresh view is still published with them; a lookup the machine refuses is a null model, as a refused view is. Every accepted refusal advances the key's read fence as a session null does, and a read is re-checked before each lookup chunk, so a read asked before a refusal, a null or `forgetSheets` asks nothing more and lands nowhere. A lookup alone is laid over the latest view held; ids named while a read is out are looked up once its whole view lands, with no second view read. A read gives up after three restarts (four passes).
- The ids whose closing a lookup answered too large are held in the view's entry (`closedTooLarge`). The transcript's row watches twice, once plainly and once with its ids, so a change of ids asks a lookup alone and never drops the model.
- After the branch review: a watched remote read or lookup that fails in transport (no `issues.refusal`) is read again, whole, on a backoff (`SHEET_RETRY_MS`, 2 s doubling to 60 s) while the key is watched, its machine serving and the client connected; a whole read landing, a refusal, a null, `forgetSheets`, the last unwatch or a disconnect stops it. Lookups out are held apart from ids answered, so an id whose lookup failed stays eligible. `sheet.list` is not tried again (in the tracker).
- `unavailableOn` names the machine by its roster name, or its ref where the roster has none.
- A roster entry that is `up` with its listing omitted (the manager omits it while the link is in reconnect grace) is an unknown listing: the machine's sheets are kept and nothing is asked, and the machine is marked to be listed again, so the next entry that lists `rl2.sheet` lists it and reads every watched session again, at an unchanged generation too. Only a known listing without the name, or the machine leaving the roster, forgets its sheets. No panel guard kept the Sheet tool out of another machine's terminal session's side column; `openSheet` was the only guard.

### M4 — The remote e2e group: the acceptance as written

**At its end.** `e2e:remote` holds the child's acceptance as cases, for a terminal session and for a MAWS-run session of machine B, and every clause of the table has its evidence named in this document.

**Touches.** `e2e/remote.spec.ts` (cases appended); `e2e/support/profile-daemon.ts` and `e2e/support/remote-scene.ts` (below); this document's Progress, Concrete Steps and retrospective; `docs/tech-debt-tracker.md` for a limit accepted.

**Interfaces.** Consumes everything of M1 to M3.

**Decisions.** Z19 and Z20. Beyond them:

- **B's sheets are real records under B's sminos home, and B's door is the stand-in.** `startProfileDaemon` exposes the sminos home it makes (`sminosHome`), and B is started with `MAWS_SMINOS_CLI` naming a launcher of `test/support/fake-sminos-cli.mjs`, as `e2e/lane-a.spec.ts`'s `sheetDoor` makes one, with its barrier where a case holds the door. A record is seeded before B starts or while it runs with `seedRecord(…, as)`, as the engine session the case's session has; a question is added to a running B's record with `rewriteState`, each under a call id of its own where a notice is expected.
- **The two kinds.** The terminal session is one the fake sminos lists as lane A with the app's member as its owner, its transcript served from the fake's plane (`terminalAgent`'s way); its row is its engine session id. B's index must hold that engine session too, or B tells no attention item for its record: a transcript of it is written into B's config home before B starts (`startProfileDaemon`'s `prepare`, as the scenes with seeded transcripts do), under the project directory the fake lists. The MAWS-run session is one B's engine host runs from a journal (`laneBOpened`'s way), listed as lane B; its record is seeded under the engine session id the journal gives it. One parameterised block runs B1 and B2 for both.
- **B restarts in place, in two steps a case can stand between.** `ProfileDaemon` gains `restart({ between?, env? })`: B's `mawsd` alone is ended (SIGTERM, then SIGKILL past the serve bound), its engine host left running, with its profile, its sminos home and its config home kept (M4's "As built" says why); `between` runs while nothing of B runs (a case writes a record there); B is started again with the same options, or with `env` laid over them (the name withheld, or served again). The scene's `b.ref` and direct port do not move: the enrolment is in the profile and the port in the environment. The scene then opens its fake sminos again on the socket the new B wrote (`rl10.json`), restates every session and owner it had listed, and waits until B's endpoint is connected and B lists them, before the case goes on. `stop` still removes everything.
- **A dropped link** is the scene's cut of A's way to B while the stand-in door's barrier holds a put; the barrier is released while the link is down and the way restored.
- **Notices** are read on A's page as `attention.notified` events (the way `e2e/c12-prerun.spec.ts` collects them), with A's window brought to the front first.

**Does not touch.** Shipped code, unless a case finds a defect in what M1 to M3 built; such a fix is reviewed at its own boundary.

**Proves.** Every clause, as the cases under Concrete Steps.

**Gate.** Class 1a, `e2e:remote`, and `e2e:cross-build` against the peer `ad9b85fb6`; then `--gates all` on the head that lands.

**As built (M4).**

- `ProfileDaemon.restart` ends B with a clean SIGTERM that leaves its engine host running, since ending everything as `stop` does would drop the MAWS-run session's row cases 5 and 6 need; each restart lays its `env` over B's original options, not over the previous restart's (case 5 serves the name again with `MAWS_E2E_ENDPOINT_WITHOUT=''`).
- "B's ledger holds the operation" is read as a `sheet.put` claim in B's `spine-ops.jsonl` with the door's put held at its barrier. The link keeps its generation through a reconnect within its grace, so case 3 reads the lost channel from B's endpoint, which numbers its channels (`channel relayed:<n>`), and shows the Send released with no "Send again". Case 5's "A's link stays up for the whole case" holds for its first part; its later parts restart B on purpose.
- A row's count is read from the `remote.attention` and `attention.changed` events main sends the window, heard on the raw bridge (bare ids, the machine beside); A starts with its way to B's hub cut until the case's listeners are in. The quiet period is a local 30 s constant in the spec (the notifier's module is outside `tsconfig.e2e.json`).
- Scenes: one per kind for cases 1 to 3 (cases 4 and 7 share the terminal session's), a case to a session, and one each for cases 5 and 6. The group's job took 27 minutes, inside its budget.
- No case found a defect in M1 to M3; nothing touched `src/endpoint/` or the wire.

## Concrete Steps

Working directory: the worktree's root. A gate tests the committed head and prints `GREEN <run-url>` or names the failed gate and its log.

**Before M1.**

    git fetch origin master && git merge origin/master
    git log -1 --format=%h origin/master -- docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md     # expect b132c1b96, else re-pin

**M1.** B6's new case is first pushed alone, on a commit of its own that is on no landing branch, and `--gates unit` on it is red at that case; the same gate is green on the milestone's head.

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote,e2e:lane-a
    scripts/ci-gate.sh "$PWD" --gates e2e:cross-build --peer ad9b85fb6

The second gate line runs the two-build group with the other build from before the `sheet` feed's name existed. It must be green at M1 (an older endpoint reads a handshake that lists a name it does not know), at M2 (an app that asked that build for the feed would have its channel closed and would not hold its link) and on the head that lands, each time with M1's case reported as run: read the run's report for that case's name, since a skip is green too. Should the gate refuse that peer, name the newest first-parent master commit before `ae747ca8f` that it takes.

**M2.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote
    scripts/ci-gate.sh "$PWD" --gates e2e:cross-build --peer ad9b85fb6

**M3.**

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:lane-a,e2e:transcript,e2e:remote

**M4.** The cases, each named by what it must show. "A" is the app, "B" the machine. Cases 1 to 3 run once for each kind of session; cases 5 and 6 hold a session of each kind in one scene; case 4 and case 7 run for the terminal session alone, since what they show (the window's held Send after the pending bound's minute; the components' drawing of a stub) is the same code for both kinds once cases 1 and 3 hold for both. Each case begins with Z19's check of its fixture on B.

1. *B1, B2, both kinds.* B holds a record with three open questions for the session. A's Needs you row for the session is calm and counts it; for the terminal session the row is the session's own, listed row. Choosing the question opens the session and its side sheet with the keyboard on the question's card; the session's "Waiting for you" card lists the three questions, and a line of it opens the sheet at its question. Two answers and one typed answer are sent in one Send; B's inbox (`<B's sminos home>/sheet/<session>/inbox.jsonl`) holds three lines, each `by: 'maws'`, under the keys the window minted; the cards read queued. One is taken back, and the inbox holds its retraction.
2. *B4.* The session's transcript holds a call in the sheet's form that asked two questions (a row of the fake's plane for the terminal session, an event of the journal for the MAWS-run one), and B's record holds the first of them closed as answered (`closedAnswered` over a seeded record, as `e2e/support/sheet-look.ts` builds its `rows` session), which the view lists nowhere. The transcript's row of that call reads the receipt on the first line. The second question is then closed in the record, and its line reads its receipt after the feed's change. The cold case is a second session of the same kind whose record was seeded with every question closed before A started, so that no summary of it was ever said to A: `sheet.list` at B, asked from A's page, does not name its engine session, and its transcript's row reads its receipts all the same. (A reload of A's window would not show this: main still holds the drained sheet's last summary.)
3. *B3, a lost `done`.* With the door's barrier down, a Send is pressed; once B's ledger holds the operation, A's way to B is cut; the barrier is lifted; the way is restored. The card reads queued without another press, the door's log shows one run, and the inbox holds the line once. The case claims that much and no more: whether the link settled it by a query or by sealing the act again depends on whether A had the acknowledgement when the way was cut, which the case does not observe; the two paths are told apart on the link's own table in M2.
4. *B3, the person's resend.* The same, with the way kept cut past the pending bound: the sheet offers "Send again" with the lines held. Restored and pressed, the door's log shows a second run, and the inbox's two lines for the question carry one key.
5. *B5.* B is started with `MAWS_E2E_ENDPOINT_WITHOUT=rl2.sheet`. A MAWS-run session's waiting question is in Needs you as today, choosing it opens the session, and no side sheet opens (`[data-sheet-tool]` is absent); the terminal session's question is on no row. A's link to B stays `up` for the whole case. Then the same on a machine that changes under an open sheet: B, serving, has the terminal session's sheet open in A with a draft typed; B restarts with the name withheld, and the side sheet draws no sheet and no Send while the MAWS-run session's question stays in Needs you as today; B restarts serving, and the sheet lists its questions again.
6. *B6.* B holds, for a session of each kind, a record with one open question when A starts. A's window is in front. No notice is raised for it. A question of a second call is added to each record while B runs: one notice for each session. Once A has run for more than `REMOTE_STARTUP_SILENCE_MS` (the case waits out what is left), B is stopped, a question of a third call is added to each record, and B restarts. A reconnects and each session's row counts three; one notice was raised for each session, the third question's, and none for the first two again. A question of a fourth call is added to each while B runs: one notice for each.
7. *B8, in the app.* B's record holds a question whose item is over a page's bound ahead of a small one (C6.1's built record). The side sheet draws the first as its header and "Too large to show on this device." and the second as a card; answering the second sends one line.

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes,e2e:remote
    scripts/ci-gate.sh "$PWD" --gates e2e:cross-build --peer ad9b85fb6

**The landing.** One pull request for M1 to M4, reviewed at the medium rung, with `scripts/ci-gate.sh "$PWD" --gates all` on its head.

**As run** (filled by M4): for each case, the run that holds it and the head it ran on.

| case | run | head |
|---|---|---|
| 1 · both kinds | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| 2 · the row | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| 3 · a lost `done` | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| 4 · the person's resend | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| 5 · no `rl2.sheet` | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| 6 · the restart | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) (A's window in front before first contact, on the hosted Mac and the mini copy) | `b0c0c50f2` |
| 7 · too large | [46475972357](https://github.com/SSFSKIM/MAWS/actions/runs/46475972357) | `b0c0c50f2` |
| the peer `ad9b85fb6`, M1's case run and not skipped | [46471238602](https://github.com/SSFSKIM/MAWS/actions/runs/46471238602) | `ef4c412a2` (the fix after it touched case 5 alone) |

## Outcomes & Retrospective

**Outcome (2026-11-30).** The child's acceptance holds as written, B6 as the owner's ruling of 2026-11-30 rewrote it ("Notify once per question"). A person at the MAWS app answers the sheet of a session on another Mac, for a terminal session and a MAWS-run session: the row in Needs you, the side sheet, an answer, a take-back, the transcript's receipts through the lookup, the waiting card, the too-large stubs. An endpoint that does not list `rl2.sheet` is asked nothing, on any channel, which the older-peer case shows against a build from before the feed's name existed. Every clause B1 to B8 has its evidence in the "As run" table and in the milestones' "Proves". No wire change; no file under `src/endpoint/` but `SHEET_ENDPOINT_ONLY`. Left for recomposition, as planned: the owner's two Macs, and the delivery of an answer to a MAWS-run agent (the parent's C5, now landed).

**What changed from the plan.**

- Z8 twice. The owner ruled mid-M1 that the app tells each sheet question once, remembered across its own restarts, in place of the machine's silence alone; the app keeps a persisted set per machine (`RemoteQuestions`). The branch review then showed that pruning that set on absence told questions twice (a daemon's snapshot answered before its sheet scan; an answer queued, then taken back after the app restarted). Since a question id is never reused in its session, the set is now bounded by its cap alone.
- §Q3: a failed put's message is the reason alone, since the components draw their own "Not sent.".
- §Q4 grew what the plan had not foreseen of a link in reconnect grace: the roster omits a machine's listing then, which is an unknown listing and not a downgrade; a watched read that fails in transport is tried again on a backoff; and a refusal fences every older read of its key.

**What the reviews found.** Each milestone's task review returned Important findings, all at transitions: placement order across rows, a never-listed peer's notices, reconnect grace in the window, lookups racing a mount, and the e2e cases' order of evidence. That every one of them was a transition, and none was a steady state, says where this kind of child's risk lies: a plan that tables the transitions (§Q4 did, for the window) still leaves the ones between two tables (main's link and the window's roster) to be found by review.

**Environment.** The self-hosted pool was down for most of the build: class 1a ran on hosted Linux (`--class1a linux`), and until master's #922 a run holding a guest-eligible group waited on the pool's harness build, read by its jobs and cancelled. `--runner macos --lane no-hosted` sent `e2e:transcript` onto that lane; the default route ran it on hosted macOS.

**Limits shipped,** each in `docs/tech-debt-tracker.md`: a row after a `/clear` (C3's, kept); a draft lost when a machine stops serving the sheet; a first contact made before the daemon's sheet scan tells that scan's questions once; a `sheet.list` that fails is not tried again; two test leftovers; two unit flakes outside the branch.

## For the composite's writer

State, like Progress: each sentence of the composite, read at the parent pin, that this child's work makes false or incomplete, with the replacement proposed. An entry leaves when the pin moves past the rewrite.


None at the pin.
