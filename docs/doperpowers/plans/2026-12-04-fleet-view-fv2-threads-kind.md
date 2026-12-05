# Fleet View, FV2 — sessions and channels in the hosted store: execution (2026-12-04)

> **Composite:** doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, child **FV2** (Threads and channels as a kind of the store). **Parent pin:** doperpowers `origin/main` at `bcf3aeef0`, where that file's SHA-256 begins `87f9bf3d15b4cd18`. The child's section there ("### FV2: …") is its purpose, acceptance and edges. Its design is D12 ("Threads and channels: a kind of the store, and the owner's acts"), the contract V4, and the Decision Log's entries of 2026-12-03 (FV3's execution document) and 2026-12-04 (the record serves Peers too). This document restates none of it. Ticket: MAWS #1017.
>
> **Built on, all landed.** The store's engine on a machine (H2, master `8f34ca0f3`): `src/endpoint/store/`, `src/endpoint/press-check.ts`, `src/mawsd/store-*.ts`, with its execution document `docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md`, whose Interfaces and "As built" lists are the truth about the engine. The store's design, `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, whose Z6 is the kind's contract. The machine's listing (Peers M1, master `58879d340`): `src/services/peers/`, with `docs/doperpowers/specs/2026-12-04-peer-sessions-design.md` §5 and §11. sminos's door for channel acts (FV3, sminos 1.80.0) and its published set, doperpowers `sminos/types/channel-act/`.
>
> **Written against:** MAWS master at `8f34ca0f3`; doperpowers main at `2e9bc4130` (sminos 1.83.0). Every fact below about what exists was read there and names its file and symbol.
>
> **Rulings taken, and from whom** (all on 2026-12-04, relayed by the dispatching session). *The composite's writer:* D12's one kind is built as two kinds, `session` and `channel` (F1). *The store's holder, who owns H2 and the engine:* a third press target judged by `press-check.ts`, with the rules F9 carries; the two kinds; a file of this child's own in the endpoint's state directory. *The Peers spec's writer, who also lands MAWS's pull requests:* FV2 holds nothing of the listing service and asks it at each read; only this machine's rows may leave it (acceptance 9); a landing in two parts behind a switch. *sminos's holder, who is also the composite's writer:* a second version of the door's set, whose add, remove and create lines carry the thread's session, built in doperpowers beside this child (F9).

## Purpose

The owner opens Fleet View and sees every session of every machine, by channel, a sleeping Mac's among them. Today nothing can show a sleeping Mac's sessions: a machine's sessions and channels are known only to that machine's sminos, and to the page only while the Mac answers. After this child each Mac keeps the hub's copy of its own sessions and of the channels its sessions are in current, as two more kinds of the hosted store, and the owner's channel acts, pressed on the page while the Mac sleeps, are carried out once by sminos's own door when it wakes. FV4, the page's fleet and its picker, reads these records and presses these acts; MAWS's Peers panel reads the session records for other machines.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/fleet-store.local.test.ts` runs a built `mawsd` enrolled at the hub's local runner, with a scripted sminos behind it and the store's scripted member in front: the member reads the machine's sessions and channels, still reads them after the daemon is stopped, sees a session leave when it turns private, and presses each channel act while the daemon is down and reads its answer after it returns, with the scripted door having applied it once.

**What it must not be.**

- Not a judge of a press. Whether a member may act is `press-check.ts`'s alone; the kinds name what a press is aimed at.
- Not a second copy of sminos's rules. Membership, liveness, aliases and summaries are sminos's, read through its two commands; nothing here derives them.
- Not a way for anything of a private session, of a session with other owners, or of another machine to reach a reader it is not for (F4, F5, F6).
- Not a cost on a quiet machine: no command and no spine load while nothing moves (F7).
- Not a change to anything in use: with its switch off (the default at landing) no kind is given, so no store engine exists and every frame and call is today's (F2).

## Progress

- [x] (2026-12-04) This document written against MAWS `8f34ca0f3` and doperpowers `2e9bc4130`, with the three holders' rulings folded.
- [x] (2026-12-04) The document's buildability review (`doperpowers:adversarial-reviewer`), first round: eleven findings. Nine changed the document, each in the section it bears on (the door binds the session for every act on a thread, F9; the standing's mark holds sminos's link, Interfaces; a thread's id is kept only for a session `@machine` owns, F4; the spawner is cut by the store's rule, F3; rows are read after what forced the read, F8; a member frame's change is heard, M2; the switch's `0` withdraws, F2; the kept file names its enrollment, M2; a channel that cannot be shown and has no kept copy sends no list, F8; what an act refreshes, the pace; the source's type made in M2). One is a limit, with its reason (an applied retire whose answer was lost reads `not-theirs`). One was half taken (the pinned set's `1.0`, which a parsed line cannot show).
- [x] (2026-12-04) The re-review of what the first round changed: seven findings, and no further round. Four changed the document (every act on a thread needs the door's set 2, whose bound holds through a request carried later and whose refusal of another session names nothing of it, F9; the reader's own word for "linked", told only once a restatement's withdrawals are done, M2; one listing ask at a time, tagged with a number that rises at each change that must sync at once, the pace; a channel that cannot be shown is left out and read for again, so that it never holds back another channel's cut, F8, which takes back the first round's ninth). Three are limits, each with its reason (an owner changed in the moment between the last check and the door's write; a request that settles after its channel was last shown; a hosted channel record lost with the kept file).
- [x] (2026-12-04) Execution started: `origin/master` merged (still `8f34ca0f3`, nothing moved); F11 settled at dispatch, M1 to M3 land as a first part where H1 is late. sminos's set 2 is being built on doperpowers branch `channel-act-set2`; M3 starts against the scripted door and the pinned copy moves to set 2 when it is published.
- [x] (2026-12-04) M1 — the records, the cut, the merge, and the machine's side of the reader. `cea53651f`, review fix `c9244a468`; reviewed clean (two findings fixed, two made Limits).
- [x] (2026-12-04) M2 — the two kinds sync. `110b626e5`..`21a5ea7c2`, review fixes `74c1ee26b` and `973d6b6c4`; reviewed, its one re-review's two findings fixed (the branch review reads that fix); hosted `static,unit,probes` green on `973d6b6c4` (run 47447355943).
- [x] (2026-12-04) M3 — the acts. `08226815e`..`01b451624`, review fixes `824cb5bf9` and `0cdb8c2d3`; reviewed, its one re-review's finding fixed (the launcher resolved once); hosted `static,unit,probes` green on `824cb5bf9` (run 47452752075).
- [ ] M4 — the acceptance on the hub's local runner (waits for the store's H1 on master).
- [ ] The branch review (doperpowers:review-code, medium).
- [ ] The Mac-only groups on the pushed head; the pull request; the landing, which is the landing architect's.

## Acceptance

FV2's acceptance in the composite, cut into clauses, and one clause the Peers spec's writer added (9). Each is seen at the last milestone in `test/endpoint/fleet-store.local.test.ts`, with a built `mawsd` (as `src/mawsd/process-endpoint.test.ts` and `test/endpoint/acceptance-local.test.ts` run one), the hub's local runner (`test/endpoint/local-hub.ts`) keeping a store, the store's scripted member (H1's test support) and a scripted sminos (Test support, below). "The member reads" means through the store's member routes (Z4); "the bytes uploaded" means every request body the machine sent under `/machine/store/`, captured at the runner. M2 and M3 show the same clauses first on H2's double of the hub.

1. **Sessions and channels reach the hub, and stay.** A machine with a working session, a stopped thread, a released session MAWS runs and two channels: the member reads one `session` record for each and one `channel` record for each channel. The released one's record says lane B and carries its `appSessionId`. After the daemon is stopped the member reads the same records, and the hub's time of the machine's last sync.
2. **A session that ends or turns private leaves at the next sync.** The scripted sminos reports one session gone and another's access `private`: within the suite's bound the member's index names neither, and the `session` kind's status counts one private session for its owner.
3. **One channel, two machines, two records.** Two daemons, each with a member in one channel: the member reads a `channel` record under that id from each machine, and `mergeFleet` over what it read gives one channel holding both members.
4. **Nothing of a private session leaves, and nothing of a session with other owners reaches the machine's readers.** A session that is a channel's lead, wrote a pin there, is the target of a request this machine wrote, owns a devcloud host of the pool, spawned another session that is sent, and then turns private, with the listing service's kept listing still warm: from that sync on, the bytes uploaded hold neither its session id, its thread id, its alias, its works-on line nor its summary's text. A session whose owner is one member, on a machine two members own, with the same five roles: its own record is read by its owner and not by the machine's other owner; the `channel` records, which both read, hold none of those five things; and the record of the session it spawned, which the other owner reads, does not name it. A session owned by name by exactly the machine's present owners, and not through `@machine`, is cut from the `channel` records the same way.
5. **A stale copy brings no one back.** Machine X drops its thread T from channel C, so T's record no longer lists C. Machine Y's sminos still lists T among C's members and holds a pending request to add T; Y syncs last. `mergeFleet` over what the member reads has T in no channel, and no `channel` record uploaded names a member.
6. **Each act, pressed while the machine is off, is applied once when it returns.** For each of add, remove, pin, unpin, retire and create: the member presses with the daemon stopped and the press waits; the daemon starts; the press is answered with the door's verdict, word for word, and the scripted door's ledger holds one application. With the daemon killed after the door applied an add and before its answer was confirmed, the press handed again is answered the same and the ledger still holds one. The same kill after a retire, with the scripted sminos no longer listing the retired thread as the real one does not: the ledger holds one application, and the press is answered `not-theirs` (Limits says why that is accepted). A retire the door refuses is answered `refused` with the door's `words` unchanged. An add pressed for a thread whose seat the scripted sminos refills, under another owner, at its barrier between the daemon's last check and the door's own: the door refuses it, since its line names the session, and the answer the member reads holds neither the new occupant's alias nor any part of its session's id.
7. **No standing, nothing written.** A member who owns neither the session nor the machine presses an add: `not-theirs`, and the door was never run. The session's owner presses a retire while the daemon is down, the scripted sminos then restates the session under another owner, the daemon starts: `not-theirs`, the door never run. A session's owner who does not own the machine presses a create: `not-theirs`. An owner's add is judged while sminos's link is down, after the scripted sminos changed the session's owner and before it restated: the press waits, and is `not-theirs` after the restatement. An owner presses a retire that names a session MAWS runs (a row that carries a thread's id and whose session the endpoint holds as lane B): `not-theirs`, the door never run.
8. **The sync's cost is under F7's bound.** By the reading and the count F7 names; the count is seen here too, from the scripted sminos's own record of its runs.
9. **Only this machine's rows leave it.** The scripted listing holds rows of two other machines, one of them another member's: the bytes uploaded hold none of their session ids, aliases or text.

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent, and one re-review of what it changed, before the build. The branch is reviewed through doperpowers:review-code at **medium** (the composite's Verification names FV2's rung), its brief naming this document and the commit that added it. The review's brief says what the acceptance's clauses 4, 5, 7 and 9 guard: bytes that must not leave, and acts that must not be applied. The store's holder is told what changed in `src/endpoint/store/kind.ts` and `press-check.ts` when the pull request opens.

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (`nice -n 10 pnpm exec vitest run <file>`; `nice -n 10 pnpm exec eslint <file>`). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions, so a commit must already hold what the gate needs. `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, project id, secret's name or value, or path of the owner's in code, fixtures, this document or the pull request; the docs gate refuses a home-folder path. A fixture's hosts end in `.test`; its sessions, channels and text are invented, or taken from `src/shared/peers/fixtures/`, which were recorded scrubbed. Nothing a real sminos printed on the owner's machine is committed.
- **The engine knows no kind** (H2's constraint, kept). No file under `src/endpoint/store/`, nor `press-check.ts`, nor the new `channel-standing.ts`, imports from `src/endpoint/fleet/`, `src/shared/fleet/` or `src/services/`; `store/kind.ts` gains one target and nothing else. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`).
- **The sheet's files are not edited:** `sheet-standing.ts`, `authorize.ts`, `actions.ts` and their suites. The channel's standing is a module of its own beside them.
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why): the new seam under `src/mawsd/` holds no runtime import of either.
- **Nothing logs content.** A log line may carry a kind's name, a record's id, a press's key, a refusal's name, a count and an exit code; never an alias, a works-on line, a summary, a door's `words`, or anything a command printed.
- **No new dependency, no new IPC name.** Nothing here crosses a process boundary that is not already crossed, so `WIRE_MINOR` does not move. Should the build find it needs a name, it takes the next free number at landing and adds `e2e:cross-build` (the landing architect's rule).
- **The floor of the listing is Peers'.** `PeersListingService` refuses a sminos below `PEERS_SMINOS_FLOOR` and a listing any of whose rows lacks `by_machine`; FV2 inherits both and adds no version check of its own for reading. The door's version is read from the door itself (`--set`), never from sminos's version number.
- **Binding inheritance:** D12's two paragraphs marked binding that this child builds: membership comes from each thread's own machine (F6), and who may press each act (F9). The store's sections 4 and 5 as H2 built them. **Contracts:** V4 (the door's lines and answers are sminos's published set at version 2, pinned in M3; the records are this document's, under Interfaces); the store's Z6, whose engine side gains F9's target.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **F1. Two kinds, `session` and `channel`.** The composite's writer took the store's holder's point: everything the hub does is per kind (a kind's switch and `set`, its list and baseline, its index entry and private count, a push subscription's list), so one kind holding both sorts could not be switched or subscribed apart. A `session` record is one session of this machine, whose it is that session's owners'. A `channel` record is one channel as this machine's copy of its log says, whose it is the machine's owners'. Presses belong to `channel`: its door is `sminos channel act`, a retire among its acts. `session` takes no press. *Lost:* one kind with an id prefix for each sort, this document's first draft.
- **F2. One switch, off at landing.** `MAWS_FLEET_STORE` in the daemon's own environment, read once where the daemon builds the endpoint's extras. Unset: the constant `FLEET_STORE_DEFAULT_ON` decides, and it is `false`; with it false no source is handed to the endpoint, no kind is built, and where no other kind is given the store's engine does not exist, as before this child. `1`: both kinds, on. `0`: both kinds are built and say they are off, so the engine sends each an empty list that says so and the hub drops what it held, and a press is `switched-off`; an off kind runs no command. *Why `0` is not absence:* a machine that synced and then merely stopped would leave its last copy at the hub, readable after its sessions turned private, until the hub's thirty days of silence. Taking the variable away after `1` does leave it so (Limits); `0` is the way off. The constant turns `true` in the change that first needs the records on every Mac (FV4's sitting or the store's switch-over), which is not this child's. *Why no switch a kind:* nobody has asked to sync sessions without channels; two kinds keep that possible at the hub, and a machine's switch for one is added when it is wanted.
- **F3. A record carries sminos's row under sminos's names, by an allowlist** (`FLEET_ROW_FIELDS`, Interfaces). The whole row is not sent: it holds the session's working directory, repository, branch, worktree and engine facts, which D12 does not list and no reader draws. A field of the list that is absent or not of its type is left out; a row whose `session`, `machine`, `state` or `local` is not of its type is no record. Beside the row, three things that are not sminos's: `read_at`, the moment the row was read, from which each `*_age` counts back; `lane`, as the endpoint's own record has it; and `appSessionId` for a session MAWS runs. *The ages are held steady:* an age is true only at its read, so a record rebuilt at each read would change every digest every time. Where a new row equals the one last sent for that session in everything but the ages, and each moment its ages imply (`read_at` less the age) is within `FLEET_TIMING.steadyMs` of the moment the last one implied, the last `read_at` and ages are sent again. *The spawner is cut by the store's rule, not only sminos's.* sminos withholds `origin.spawnerSession` by audience, and a listed session's audience is the whole org, while a store record is its owners' alone. So where `by_machine` is null (the spawner is this machine's), `origin.spawnerSession` is kept only where the spawner is itself sent in this read and every owner of this record is among the spawner's resolved owners; otherwise it is sent null. Where `by_machine` names another machine, both are sent as sminos gave them: this machine holds no record of that session, and sminos's own rule is all there is (the Peers spec's §11, item 3). *What sminos draws from the thread's other sessions is cut by the same rule* (the branch review): `summary`, `charge` and `status` may be a refilled seat's predecessor's or a concurrent session's, and `first_joined` is the thread's earliest start. Each is sent only where every other session seen live on the thread since this session's first sight there, wherever it is now (beside it, ended, or on another thread), is a session sent in this read whose owners hold every owner of this record, and, for `summary` and an aged `charge`, only where the moment its age implies is at or after the session's first sight on its thread, which the reader keeps (`fleet-kept.json`'s `seen`, started again on a change of thread); `status`, which has no age, only where it differs from the status seen then. Otherwise it is sent null with its age, before the ages are steadied. The Peers spec's field table (§11) is the authority for the fields Peers reads; a test holds the allowlist to `SminosRowSchema`'s keys, less `local`, which a store row does not carry (it is the uploading machine's by construction).
- **F4. What is sent, and what is open.** One function decides both, from one synchronous look at the endpoint's own records, and both kinds call it; nothing else decides either.
  - A row is **sent** as a `session` record when all of these hold: it is marked `local`; its state is neither `retired` nor `gone`; the endpoint holds a record for its session (`rl10.members`' `recordOf`, which reads the member frame sminos reported, whatever its lane, and writes nothing; it holds only this machine's sessions); that record's `access` is not `private`; and its owners resolve to between one and `STORE_OWNERS_MAX` members. Where two local rows name one session, the first in the listing's order that has not ended is its row, so a session has one record. Owners resolve as authorization resolves them: a member id stands, and `@machine` is the machine's owners as the head gives them (`machineOwnerMembers`, `src/endpoint/grants.ts`).
  - A session whose record says `private` is counted in the `session` kind's `status.private`, by its resolved owners, with no notice; at most `STORE_PRIVATE_MAX` owner sets, the largest counts first. A session with no record is neither sent nor counted: its privacy cannot be read, and the store's rule is that it is then private.
  - A sent session is **open** when its record's own owners name `@machine`. Every reader of a machine-owned record, whenever they read it, is then an owner of that session by the same rule. *Why not "its resolved owners hold every owner of the machine":* the hub serves a machine-owned record to the machine's owners as they are when it is read, and a Mac can sleep while a member is made its owner; a session owned by name by the owners of the day would then be named to someone who is not among them.
  - *Why the endpoint's records and not the listing:* D12 binds that the machine's own record of privacy decides. The listing carries no access, and the endpoint's records are what every other decision on this machine reads.
- **F5. A `channel` record names no session.** It is made for each channel some open session's row lists, from `sminos channel show <id> --json`, and carries only: the channel's id and name; the lead's event; each pin's event; the requests this machine wrote; the devcloud hosts it knows (Interfaces has the shape). Of what `channel show` prints, these never leave: `members`, the pool's counts (they count members a reader may not see), a request's `session`, `target`, `by` and `machine`, a host's `account`, `creator` and its owner's `session` and `alias`, the `devcloud` coverage object, and a writer's name wherever it is not a person's (`<machine>/human`, by `person_writer`'s grammar). A thread's id is kept, in the lead, in a request and as a host's owner, only where it is the `thread` of an open session of this machine, sent in the same step; otherwise it is null, and a lead says it is cut so that a reader does not take it for a cleared lead. A request's `reason` is kept only where it is a plain word (lower-case letters, digits and `-`). The cut is applied at every read, to a kept copy as to a fresh one, since which sessions are open can change with no change of the channel. *Why a remote thread's id is cut too:* this machine holds no record of its privacy. The cost is that a request this machine wrote for a thread of another machine shows with no thread (Limits).
- **F6. Membership is the thread's own machine's word, and the merge is a pure function.** A thread is in a channel when its `session` record's row lists the channel; a `channel` record never adds one (D12, binding). `mergeFleet` (`src/shared/fleet/merge.ts`), which this child builds and FV4 consumes, makes one channel of several machines' records by the rules under Interfaces: the newest event wins for the lead and for each pin, requests join by id with a settled state over a pending one, a host's details come from whichever record has them, and a session in two channels is in both and counted once. It is built here because acceptance 3 and 5 are statements about it.
- **F7. When a read runs, and what it may cost.** *The bound:* the sminos commands these kinds cause use under 0.6 CPU seconds a minute, averaged over any hour, on a machine of the owner's fleet's size whose sessions change state continuously (1% of one core, the floor of `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`); and none at all, with no spine load, in an hour in which nothing below moves. *How it is held:*
  - A change of the set of sessions, of a session's lane, access, owners or channels, of the machine's owners, or of a lane B session's join reads at once (after `settleMs`). So does an act this machine's door applied. These are rare, and one of them is a privacy turn, which the store wants gone from the hub in seconds.
  - A change of only a session's state, alias, project or title is let through at most once in `churnMs`, and is followed by one more read `churnMs` later, since a summary is written after its turn ends and nothing signals it.
  - A channel is shown again when it is new to the set, when this machine's door applied an act to it, or when its kept copy is older than `channelMs` at the end of a `session` read. Nothing shows a channel on a timer.
  - What paces this is kept on disk (`fleet-kept.json`), because a unit daemon re-executes after every release of the spine: an in-memory pace would let every restart read.
  - *How it is measured.* A reading and a count. The reading (M1): the user and system CPU seconds of `sminos list --org --json` and of `sminos channel show <id> --json` for each channel with a local member, the median of three runs each on one of the owner's Macs at an ordinary load (Peers' M0 read 1.6 to 1.8 s for the listing). The count (M2, a suite on the injected clock): once a first read has settled, an hour in which twenty sessions in eight channels change state every ten seconds causes at most 13 runs of the listing and shows each channel at most once; the hour after it, with nothing moving, causes no command and loads no spine. The bound holds when 13 × the listing's reading plus each channel's reading once is under 36 CPU seconds. Where the reading breaks it, `channelMs` and then `churnMs` are raised to the smallest values that hold it, never below their defaults, and the reading, the count and the constants are written under Interfaces.
  - *Lost:* a hold on the listing service, which keeps its two-second stamp timer running inside the spine; a read at every slow pass, 2.5% of a core; state taken live from the endpoint's records between reads, which is the better answer to a state five minutes old and needs rows kept across the daemon's re-execution and a rule for a row whose listing lags its state (Limits).
- **F8. A read is whole, its rows are newer than what forced it, and its records come from one moment.** Everything that awaits comes first: the link to sminos (below), the listing, the channels shown. The records are then made in one synchronous step from the rows read and the endpoint's records as they are in that step. *The rows:* a read is made only from a listing whose command started after the last change that must sync at once (the pace's `N`, Interfaces). The reader asks the source for `fresh()`, never for the listing service's kept listing, which may predate the change; one ask runs at a time and both kinds' reads share it. Where `N` moved again while the read awaited, the read answers null and the engine's pass is made again. Without this a listing ten seconds old would be committed under the stamp of the change it predates, a dropped thread would stay in its channel, and nothing would read again. *Null:* a read answers null, so no list is sent and the copy stands, while the reader is not linked (the pace's word, M2: with no link to sminos at all it answers at once, with no spine loaded; with a restatement not yet done it waits `linkWaitMs` first; it looks again in the synchronous step); when the listing cannot be read (logged once a cause); A channel that cannot be shown does not fail the read: it is made from its kept copy whatever its age, and with none kept it has no record in that read and is read for again (the pace's table; logged once a channel). *Why the difference:* without the link or the listing nothing says which sessions are private, and a record must never be removed because the machine could not read it. A channel's record is replaceable, and holding the `channel` list back for one that cannot be shown would hold back every other channel's cut with it, a thread that has just stopped being open among them. The cost is that a hosted record can be dropped when its kept copy was lost and its show fails (Limits).
- **F9. Who may press, judged by the store's check, and bound at the door** (the store's holder's ruling; D12, binding). `store/kind.ts`'s `PressTarget` gains `{ of: 'channel'; thread; session; machine? }`. An add, a remove and a retire need the member to own the thread's session; a create needs that and the machine; a pin and an unpin need the machine and use today's `{ of: 'machine' }`. The press says which session the owner was shown for the thread in its signed line's `session`; who owns that session is read from the endpoint's own record, never from the press. `press-check.ts` judges the target through `src/endpoint/channel-standing.ts`, built like `sheet-standing.ts`: prepared once, then judged in the synchronous step before `stage` and before `door`; Interfaces has its table. The step also notices that the machine's sessions, or sminos's link, moved since the listing it reads from: that answers *moved*, and the standing is prepared again. **The door enforces the same session where it makes the effect.** MAWS's last check and sminos's own resolution of the thread are some hundreds of milliseconds apart (the spine, the locator, the command's start), MAWS holds none of sminos's locks, and a seat refilled in between under another owner would have its membership changed by the old occupant's owner. A retire's line already names the session and the door refuses another (FV3's K11). For an add, a remove and a create the door must do the same, which is a second version of its published set, taken by sminos's holder on 2026-12-04 and built in doperpowers, not here: those three lines gain `session` as a required field, a line keeps `v: 1`, the door refuses, where the effect is made, a thread whose current session is another, and `--set` prints `set: 2`. Two things this document asks of set 2 beyond that, which the re-review found and sminos's holder is told: the bound holds through a request the door wrote and sminos carries out later (a `pending` add, and a create's first member), so a seat refilled before the carry is not placed; and the refusal of another session, a retire's among it, says nothing of the present occupant, since today's words for it give the seat's label and the start of the new session's id, and F10 hands a verdict's words to the member who pressed. So until a machine's door says set 3 (set 2's lines, with the bound kept through a later carry by every carrier, doperpowers #763; settled by the dispatching session on 2026-12-04), `admit` answers `old-door` for every act on a thread, a retire among them, and takes a pin and an unpin. *What "standing changed while it waited" needs from `stands()`:* nothing. A press is judged from the top when it is handed and again in the step before the door, each time against the head, the ranks and the records as they are then; `stands()` covers only what `admit` read, which is the door's version.
- **F10. One press, one act, and the door's verdict is the receipt.** A press of kind `channel` has `record: null`, a null `bound`, no files and exactly one line, which is the door's line exactly. `admit` reads the press, the pinned set's guards and the door's version, and nothing else. The door is run once for a line; running it is the lookup (FV3's K7), so the kind gives no `known` and no `stage`. Interfaces has what each exit becomes. The verdict is returned as printed: its `words` are about the thread the member has just been judged an owner of.
- **F11. Landing in two parts where the store's H1 is late.** M4 runs against the hub's local runner keeping a store, which is H1's and is not on master at this writing. M1 to M3 are proved on H2's double. Where master does not hold H1 when M3 is reviewed clean, M1 to M3 land as a first part, which F2's switch makes safe (settled by the dispatching session on 2026-12-04, at dispatch): its pull request names `MAWS_FLEET_STORE` and says it is off, so the landing architect can check that no kind is given, no store engine exists and no frame changed. M4 then follows on this branch, after master, once H1 is on it.

## Plan of Work

### M1 — The records, the cut, the merge, and the machine's side of the reader

**What exists at its end.** The shapes both kinds send and FV4 reads, the function that cuts a channel's record, and `mergeFleet`, each with its suite. A spine service that runs `sminos channel show`, `sminos channel act` and `sminos channel act --set`, and a seam that gives the endpoint the listing and that service across the spine. Nothing calls the seam yet. The reading of F7 is taken and written under Interfaces.

**What it touches.** New: `src/shared/fleet/` (`records.ts`, `merge.ts`, `source.ts`, `timing.ts`, their suites); `src/services/channels/` (the service and its suite); `src/mawsd/fleet-seam.ts`. Edited: `src/services/spine-root.ts` (`SpineRoot.channels`, made where `peers` is, from the same inputs). `src/shared/fleet/` is the directory the composite gives FV4; this child writes its first files.

**Interfaces.** Exposes `SESSION_KIND`, `CHANNEL_KIND`, `SessionBody`, `ChannelBody`, `FLEET_ROW_FIELDS`, `fleetRow`, `cutChannel`, `mergeFleet`, `FleetSource`, `ChannelsService`, `FLEET_TIMING` (all under Interfaces). Consumes `PeersListingService` and `RawRow`, `locateCommand` (`src/services/sheet/locate.ts`), `runBoard` and `boardEnvironment` (`src/services/task-board/cli.ts`).

**Decisions that are this milestone's.**

- **The channels service is the board's service in small.** It finds the command as the listing service does, runs it with no shell, the parent session's variables removed and `SMINOS_HOME` set, bounds each run (`showMs`, `actMs`, `setMs`) and never rejects. `show(id)` answers the parsed object or that it could not be had; it does not interpret it. `act(line)` writes one line to standard input and answers the exit code and the output, uninterpreted. `doorSet()` answers `set` with the set's number and acts, `none` where the command is not installed or exits 2 for `--set` (a sminos with no door), and `unknown` for anything else. It registers no command on the bus: its one caller is in process.
- **The seam loads the spine as an event** (`spine.ensure('event')`, which wakes no engine host), as `store-seam.ts` does for a kind's reads, for each of the source's calls, and answers a failure, never a throw, while the spine cannot be loaded. It holds nothing of the listing service, and asks it only for `fresh()`, a read that starts after the call: the service's kept listing may predate the change a read is for (F8).
- **`cutChannel` takes what `channel show` printed and the set of open threads' ids, and returns a `ChannelBody` or null.** It reads openly, as `cutRow` does: a field it does not know is dropped, a field it knows of the wrong type is left out or, for the id and the name, makes the result null. It is the only place a `channel show` object is read, so F5's list is proved in one suite.
- **The reading.** On one of the owner's Macs with sminos at the listing's floor or above: three runs of each command of F7 under `/usr/bin/time -l`, the medians taken; and one run of each command piped to a script that prints only key paths and types, compared by eye with the shapes `fleetRow` and `cutChannel` read. The medians, the number of channels and the constants that follow go under Interfaces; the outputs are not committed. A shape that differs from what this document says is fixed here, in the code and under Interfaces, before M2.
- **Pitfalls seen in the code.** `channel show --json` prints `lead_event` only where the log holds a lead event and every writer's file reads; absent is "this copy cannot say", not "no lead". `pins` lists an unpin, with `op: 'remove'`. A pin's `id` is there only for a person's pin. `pool[].vm` is there only for a machine devcloud answered for, and `spent` moves at every read, so a host's entry changes the record's digest each time it is shown: that is why a channel is shown at most once in `channelMs`. A row's `thread` is a thread's id and is not its `session`.

**What it does not touch.** `src/endpoint/`; `src/services/peers/`; the daemon; any wire file. The source's type is in `src/shared/fleet/`, which the endpoint may import and whose rows are untyped there, because the endpoint module imports nothing of `src/services/`.

**What it proves.** F3's allowlist against `SminosRowSchema` and against the recorded rows of `src/shared/peers/fixtures/`; F5, field by field: for a `channel show` object that names one session in every place a session can be named, the cut's output holds none of that session's ids or names unless its thread is in the open set, and never a member, a count, a non-person writer or an account; a cut lead is told from a cleared one; `mergeFleet`'s rules, each with a pair of records that differ in it, and acceptance 5's shape (a stale machine's record cannot add a member, since no record holds one); the service's three calls against a scripted sminos, each exit of the door passed through unread.

**As built (M1, `cea53651f`), for M2 and M3.** `fleetRow` is one row's allowlist and nothing more: F3's spawner rule, which needs the other rows of the read and the owners resolved, is the reader's (M2); `origin.spawnerSession` is carried only where sminos printed that key, and `FleetRow.owners` may be null. `cutChannel` makes `lead: null` of a `lead_event` whose `ts` or `seq` is not of its type and never reads the top-level `lead`; it drops a request or pin of an unknown state, op or id, keeps a pin's `id` only for a person's pin in the 32-hex request form, and nulls a host's mistyped field; a time is kept only in the form sminos writes one (UTC ISO, `Z`, an optional fraction), so a lead or pin event with another `ts` is dropped and a request's is null (`c9244a468`: a malformed log cannot carry an id out in a time). `mergeFleet` orders copies by machine ref first and compares `ts` as an instant, falling back to text. `doorSet()` takes an answer only with `v: 1` (else `unknown`), keeps a `set` or `none` answer per token, so the door is asked once per installed sminos, and never keeps `unknown`; the token is the manifest's version, else the command file's identity, else `not-installed`. `show` runs nothing for an id that could read as an option. `act` adds the line's trailing newline, answers an overflowing output as code `null`, and logs nothing of the door's exits (M3's kind logs them). The seam's own failure words are `no-spine`, `no-listing` and `failed`. The scripted sminos is `test/support/fake-sminos-fleet.mjs`.

### M2 — The two kinds sync

**What exists at its end.** With the switch on, an endpoint keeps the hub's copy of this machine's sessions and channels current, paced by F7. Acceptance 1 to 5, 8's count and 9, on H2's double.

**What it touches.** New: `src/endpoint/fleet/` (the reader that both kinds share, the two kinds, the pace and what is kept), with suites under `test/endpoint/`; `src/endpoint/channel-standing.ts`, holding only `ThreadSource` and `ChannelUnavailable` (M3 adds the standing to it), since the engine's side may not import from the reader's. Edited: `src/endpoint/endpoint.ts` (`EndpointOptions.fleet`, the source; where it is given, the two kinds are built and join `options.store`'s), `src/endpoint/index.ts`, `src/endpoint/state/store.ts` and `state/unenroll.ts` (`fleet-kept.json`, kept as `store-synced.json` is), `src/endpoint/rl10/members.ts` (one more listener, below), `src/mawsd/endpoint-seam.ts` (`EndpointExtras.fleet`), `src/mawsd/daemon.ts` (F2's switch and the seam).

**Interfaces.** Consumes M1's shapes, `FleetSource` and `FLEET_TIMING`; H2's `StoreKind`, `KindRead` and `KindStatus`; `rl10.members` and `rl10.sminosView()`; `machineOwnerMembers`. Exposes `ThreadSource` and `ChannelUnavailable` (Interfaces), the reader's `ask`, `mark` and `of`, which fill it, and `acted(channel)`, which M3's door calls.

**Decisions that are this milestone's.**

- **One reader, two kinds.** The reader owns the rows last read, the pace and the kept file. Each kind's `read()` asks it for that kind's records; the reader makes one listing command serve both where they come together. Each kind's list is whole on its own. The engine runs the two kinds' passes apart, and nothing here orders them: a reader of the copy already meets a channel whose members it has not read yet.
- **The stamps** (Interfaces has the table). `session`'s is the digest of what must sync at once, the churn mark as last let through, and a counter. `channel`'s is the digest of which sessions are open with their channels, and a counter. Both are null while the reader is not linked, so the engine's pass reads and the read answers null. Every part is kept on disk or computed from the endpoint's records, so a daemon started again computes the stamp it had and reads nothing. *Why a counter and not a mark of content for what a channel's log says:* it can be learnt only by running the command, and the events that make a read worth its cost are known when they happen.
- **`watch`** for both kinds is a new listener on `rl10.members`, `onSeen`, and a change of the org's head, settled for `settleMs`; for `session` also the pace's own timers, and for `channel` the reader's word that its counter rose. Neither loads the spine. A timer that the daemon's exit loses costs one late read at most. *Why a new listener:* `Members`' `onChange` tells only of what authorization reads (owners, access, shares, launch, lane, a session come or gone; `#changed`), so a frame that moved only a session's channels or state would wake nothing before the engine's slow pass. `onSeen(listener)` is told, with which of these it was, whenever a member frame is taken that differs from the one held, when a session goes, when a lane B session is joined, when sminos's link ends, when a restatement opens, and when one is done. *Done is not `restating` turned false:* `Members.restated()` clears that flag first and then awaits the withdrawal of each member the restatement left out, and until the last is withdrawn `recordOf` still answers for it, with the owners and access of before. So "done" is told at the end of `restated()`, and the reader's own word for **linked** is built from these tellings alone: false from a link's end or a restatement's opening, true from "done" on the same link. No read, no stamp and no standing reads `sminosView().restating` for it. `onChange` and its listeners are as they were.
- **A session the endpoint holds that no row names yet** (a seat spawned seconds ago) is read for again `arrivalMs` later, twice at most for one session.
- **`fleet-kept.json`** holds the pace, the steadied ages and the `appSessionId` last seen for each session sent, and each channel's copy as `channel show` printed it, less what F5 never sends (so a thread's id is in it, and the cut is applied at every read). It follows `store-synced.json`'s rules, all of them: it names the enrollment it was made under (`of`, as that file does); one out of shape, or made under another enrollment, is nothing held and costs one full read; it is written only under the enrollment it was read with; it is moved aside where that file is. A change of enrollment (`Endpoint`'s `enrollmentChanged` path) drops everything the reader holds in memory, its rows and its timers among it, and a read that was awaiting then answers null. *Why the `appSessionId` is kept:* across a restart with the spine cold a lane B member is not joined again, and a record that lost and regained the id at every restart would be uploaded each time.
- **A kind that is off** (F2's `0`) answers a constant stamp, a read of no records whose status says off, and `switched-off` to `admit`; it asks the source for nothing and starts no timer.
- **A record too large** is the engine's to stub; `stub` answers a session's alias and state, and a channel's name and `channel`.
- **Pitfalls seen in the code.** `sminos list --org --json` prints every machine's rows this machine can read: F4's first condition is what keeps the others here, and acceptance 9 proves it. `rl10.members` keeps what it held when sminos's connection ends, until the next restatement: that is why the link is asked for and not the map's size. `Members.record` for lane B under an app session can write the handed-off mark; a read here must write nothing, so `recordOf`. `test/endpoint/hub-link.test.ts` is in `TIMING_NODE_TESTS` (`vitest.config.ts`); a new suite that waits on real timers belongs there, and one that injects its clock does not. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module.

**What it does not touch.** `press-check.ts`, `store/kind.ts`, any door. The `channel` kind's `admit` refuses every press `malformed` until M3; `session`'s always does.

**What it proves.** Acceptance 1 to 5, 8's count and 9, on H2's double with the rig of `test/endpoint/store-rig.ts`. Beyond them: a second engine over the same state directory and unchanged records sends both lists on the new link and asks the source for nothing; a read while sminos is restating answers null and the hub's copy stands; a listing that fails sends no list; a channel that cannot be shown keeps its kept copy and the sessions still sync; a session turned private between the listing's read and the step that makes the records is in no record of that read; a state change inside `churnMs` moves no stamp, and the one after it does; a lane B member unjoined after a restart keeps its `appSessionId`; with the variable unset the endpoint's `hello` lists what it lists today; with it `0` after a sync, the hub's double holds no record of either kind and each list says off; a thread dropped from a channel while the listing service's kept listing and the reader's rows are both warm, with nothing moving after, is out of that channel in the hub's copy (the read is made from a listing begun after the drop); a frame that moves only a session's channels wakes a pass within `settleMs`; with a restatement that left two members out and the first one's withdrawal held, no read is made and no stamp is answered until the second is withdrawn too; with the listing service's kept listing warm and one kind's `fresh()` held, the other kind's read joins that ask and neither sends a row read before the change; a channel that lost an open thread is cut in the same list in which a new channel could not be shown; a channel that cannot be shown and has no kept copy is left out of that list, is read for again, and holds back no other record; an enrollment replaced while a `channel show` is awaited sends nothing of that read; a spawner that is this machine's and private, or owned by another member than the spawned session's, is null in the spawned session's record, and one on another machine is as sminos gave it.

**As built (M2, `110b626e5`..`973d6b6c4`), for M3 and M4.** `EndpointOptions.fleet` is `{ source, on, timing? }` (`FleetOptions`): F2's `0` needs both kinds built and off, which a source alone cannot say; `on: false` builds no reader. A `MAWS_FLEET_STORE` other than `1` or `0` is taken as unset and logged once. The reader is `src/endpoint/fleet/reader.ts` (`FleetReader`, which implements `ThreadSource` and has `acted(channel?)`); the kinds are `fleetKinds(reader)` in `kinds.ts`; F4's choice is `select.ts`; the kept file is `kept.ts`, and it keeps, beyond the pace's shape, a digest of each sent row less its ages (F3's steadying needs the row last sent) and the follow-ups owed (`follow`: the arrival and drift reads and a missing channel's retry, so a restart owes them). The channel kind's `status.set` is read through `doorSet()` at each channel read. A private session is counted only where it has a local row that has not ended. "Done" is told only for a restatement opened on the link still held (`Members` counts its links). The settle is the first change of a burst plus `settleMs`, not a debounce, which continuous churn would never let fire. A show whose cut names another id than the one asked is not shown. Every read is bound to the `N` its stamp was taken under and answers null where `N` moved; a stamp call that a newer one began after answers null and binds nothing; a churn release, a trailing read and a session follow-up raise `N`, so an ask in flight under the old one answers moved. One session follow-up serves every session it finds owed, at most two tries each. The hub double's `hold(call, kind?)` takes a kind.

### M3 — The acts

**What exists at its end.** A press of kind `channel` is judged by the store's check on a target of its own and handed to sminos's door once. Acceptance 6 and 7 on H2's double.

**What it touches.** New: `src/shared/fleet/acts.ts` (the guards for a line and a verdict) and `src/shared/fleet/channel-act/` (sminos's published set at version 2, copied whole, beside a provenance note naming the doperpowers merge commit, the sminos version and the set's digest). Edited: `src/endpoint/channel-standing.ts` (the standing), `src/endpoint/store/kind.ts` (the target, and its header's line on what `admit` names), `src/endpoint/press-check.ts` (the target's branch, the context's `channel`, two words), `src/endpoint/endpoint.ts` (the check's context), `src/endpoint/fleet/` (the `channel` kind's `admit` and `door`), `test/endpoint/press-check.test.ts`.

**Interfaces.** Consumes M2's `ThreadSource`, `ChannelUnavailable` and `acted`, M1's `FleetSource.act` and `doorSet`, and from doperpowers the door's set 2 (F9). Exposes nothing new to a later milestone.

**Decisions that are this milestone's.**

- **The standing's table is under Interfaces and is the whole of it.** The module speaks of a thread, a session and a member, and knows no kind. It carries its own once-more rule, in `judgedOnce`'s form, since `sheet-standing.ts` is not edited.
- **`press-check.ts` gains two words:** the refusal's detail `channel`, and the wait `channel-unavailable`. A target whose `thread` or `session` is empty is `malformed`, `no-session`, as a sheet target naming none is. Every check of `unmoved()` is made again on the continuation after a standing prepared once more, as for a sheet.
- **`admit`**, in this order: a kind that is off, `switched-off`; the press's shape (F10), by the pinned set's guards, else `malformed`; the door's version through `doorSet()`: `none` is `old-door` with the detail `no-door`; a set below 3 for an act on a thread (add, remove, retire, create), or a set that does not list the act, is `old-door` with the detail `set-3`; `unknown` is a wait; then the target, its `session` the line's. `stands()` is true while the token `doorSet()` answered is the one the kind last saw.
- **The pinned set is set 2, and is held by a test** that recomputes its digest, takes every example line and verdict through the guards, and refuses every line of `invalid.json` as parsed. The guards are written by hand to the schemas' subset; no schema library is added. Of `rejected.json`: a name holding a lone surrogate is refused by the guard; `v` written `1.0` cannot be told from `1` in a press, which arrives parsed, so the test there is of what is sent, that the line written to the door is the press's line serialised by `JSON.stringify`, whose `v` reads `1`. **Set 2 is published** (doperpowers #758, merged as `eb3f5b5ad8d15d48580535e6c75fbe232854f770`, sminos 1.87.0, the first release whose door prints `set: 2`): the copy is `sminos/types/channel-act/` at that commit, and the provenance note names it. As published: `session` is required on add, remove, create and retire; a refusal of a session that moved, of any of the four, names only what the line carried (the thread's and the session's ids); the bound holds through a request carried later only where the sminos that carries it is at set 2 or later (its README); and a request from outside the thread's machine may stay `pending` or settle refused `read-only` before it reaches the bound. FV2 still reads the door's `--set`, never the version number. **The floor for an act on a thread is set 3** (doperpowers #763, the same lines, with a bound request written in a form a carrier below set 2 skips): Set 3 is published (doperpowers #764, merged as `87ed8c43b523e82771aaa1167c4e1389e368cd15`, sminos 1.88.0) and is the pinned copy, byte for byte, its README the authority; beside the lines, it writes a bound request with its session in `bound` (which the cut never carries), adds a request's reason `superseded`, and stops listing a request past its lifetime, which nothing here reads as a fate.
- **After a receipt whose verdict is `applied` or `pending`** the kind calls `acted` with the verdict's `channel`, or with none for a retire, whose verdict names none. It makes both kinds read again from a listing begun after the act (the pace's table), so the copy shows the act within seconds and not at the next refresh.
- **A session MAWS runs is refused before the door.** The standing answers *lost* for a session the endpoint holds as lane B, so a retire aimed at one ends `not-theirs`; the door refuses one too (FV3's K11). Two checks, because ending a session MAWS will restart cannot be undone.
- **Pitfalls seen in the code.** The door refuses a caller that is a session (exit 3): the run must lose the parent session's variables, as the board's does. A verdict's `key` is the line's, not the press's. `refused` with `reason: 'key-reused'` is a verdict and so a receipt. `judgePress` freezes the press it proved: the kind changes nothing of it.

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); the `session` kind; sminos.

**What it proves.** Acceptance 6 and 7 on the double with the rig of `test/endpoint/store-press-rig.ts`. In `press-check.test.ts`, the target's matrix: *holds* for the session's owner, and for a create only with the machine too; `not-theirs` with `channel` for a member who owns neither, for a thread the listing does not name on this machine, for a thread whose row names another session than the bound's, and for a lane B session; *moved*, then judged again, when the ranks are no longer current, when the machine's set of sessions moved between the judgment and the step, and when sminos's link ended or a restatement opened between them, with every id unchanged and an owner changed meanwhile (the step must not answer from the records the link left behind); a session's owners changed between the two answers by the record as it is in the step; `channel-unavailable` as a wait when the listing cannot be read and when the listing names a session the endpoint holds no record of. Beyond them: each exit of the door becomes what Interfaces says; a verdict out of shape or under another key is a wait and never a receipt; a press with two lines, with a file, with a `record` or with a `bound`, or an add with no `session`, is `malformed`; an add and a retire at a door of set 1 are `old-door`, and a pin there is taken; a press of kind `session` is `malformed`.

**As built (M3, `08226815e`..`0cdb8c2d3`), for M4.** The pinned set is `src/shared/fleet/channel-act/set/`, with `channel-act/PROVENANCE.md` beside it (a `.gitattributes` `-text` line keeps git from converting it): set 2 as published at doperpowers `eb3f5b5ad`, its set number made 3 in its four places and its manifest recomputed, until #763 merges and the copy becomes set 3 as published. The reader exposes `channelDoor` (`doorSet`, `act`, `acted`, a log), so `fleetKinds(reader)` keeps its signature; the kind's door method is named `run`, so no `.door(` is called outside the road. `stands()` compares the token of the kind's latest `admit`, and an `unknown` clears it. **An act runs only at the door its admission proved:** `act(line, token)` takes the token `admit` saw, read before anything awaits in the road's step, and the service runs the door only where the sminos it finds now has that token, else `{ started: false }`, a wait, and the press is admitted again; the launcher is resolved once (`realpath`) and that one path gives the token and is run. A second `moved` on a thread's step is the wait `channel-unavailable`; `mark()` null in the step is always a wait. Exits other than 0, 2 and 3 wait; the kind logs only exit 3 and an exit 0 with no verdict, once a press. A verdict is matched by the line's key alone. `old-door`'s detail is `set-3` also for a pin or unpin at a door whose set does not list it. M3's scripted door runs in process (`FakeSource`); the `.mjs` script's ledger is M4's. *A trap for M4's rig:* a press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever.

### M4 — The acceptance on the hub's local runner

**What exists at its end.** `test/endpoint/fleet-store.local.test.ts`, which runs the Acceptance section as written, and the limits written where they are kept. FV2 is whole.

**What it touches.** New: the suite and its scripted sminos under `test/` (Test support). Edited: `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document (Progress, the reading and the count under Interfaces, "For the composite's writer").

**Interfaces.** Consumes everything above, and from H1 as landed: the store in the hub's local runner and the scripted member (`apps/desk-hub/test/support/store-member.ts` on H1's branch). Read H1's execution document, "What H2, the kinds and Fleet Web hold to", before writing the suite.

**Decisions that are this milestone's.**

- **It starts only on a branch that holds master with H1** (F11).
- **The machine is the built `mawsd`,** as the two suites the Acceptance names start one, with `MAWS_FLEET_STORE=1`. Two daemons for clauses 3 and 5.
- **"Off" is the daemon stopped,** and "killed" is its process ended between the scripted door's application and the hub's confirmation, which the scripted door's barrier makes exact.
- **Each clause that says a thing is absent** searches the captured bodies for the literal strings, and first shows that the same search finds them in a control taken before the turn, so a search that could never match proves nothing.

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** The Acceptance section, clause by clause, and with it the whole `unit` gate.

## Concrete Steps

All from the worktree `.claude/worktrees/fleet-view-fv2`, on branch `fleet-view-fv2`.

    nice -n 10 pnpm exec vitest run <one test file>       # iterating on the MacBook: one file a run
    scripts/ci-gate.sh . --gates unit --affected          # iterating on Actions; never landing evidence
    scripts/ci-gate.sh . --gates static,unit,probes       # each milestone's end, and the head before review

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job and keeps its transcript under the directory the script prints; a suite's own result is read with `gh run view <id> --log`.

M1's reading, on a Mac with the owner's sminos, under `nice`, with nothing of the output kept:

    for i in 1 2 3; do /usr/bin/time -l sminos list --org --json > /dev/null; done
    for i in 1 2 3; do /usr/bin/time -l sminos channel show <channel id> --json > /dev/null; done    # for each channel a local row lists
    sminos channel act --set                                                                        # expected: {"v":1,"door":"channel-act","set":1,"acts":[…]}

Each `time` prints `user` and `sys` seconds; the reading is the median of their sum.

Before the pull request, on the pushed head (the Mac-only groups are run by the dispatching session where the executor cannot):

    scripts/ci-gate.sh <sha> --gates static,unit,probes,unit:darwin,e2e:lane-a,e2e:remote,e2e:machines,e2e:supervisor-daemon

Those five are the groups H2 named for the files this child also edits (`daemon.ts`, `endpoint.ts`, `endpoint-seam.ts`, `spine-root.ts`); they are expected green with no edit to a spec, since the switch is off. `ci-gate` prints `missing e2e:<group>` for a group the change reaches and the call left out: its warnings on the head are the final word on groups.

**Landing** (the landing architect's rule). The pull request's head holds current master; class 1a (`static,unit,probes`) is green on that exact tree, with every touched e2e group; the architect is then sent the head's sha and the run, and lands it. The pull request names F2's switch and says it is off. Nothing here merges.

## Interfaces and Dependencies

### The records (`src/shared/fleet/records.ts`)

```ts
export const SESSION_KIND = 'session';
export const CHANNEL_KIND = 'channel';

/** A `session` record's body. Its envelope: id, the session's id; whose, { of: 'session', session, project, owners } with the
 *  owners resolved (F4) and the project the endpoint's member frame names, null where it is no store name; lapses null; no bytes; no notice. */
export type SessionBody = {
  v: 1;
  read_at: string;               // ISO, milliseconds: every `*_age` of `row` is seconds before it (F3)
  lane: 'A' | 'B';               // the endpoint's own record
  appSessionId: string | null;   // lane B: the endpoint's join, else the one last kept for this session; lane A: null
  row: FleetRow;                 // sminos's names, FLEET_ROW_FIELDS alone
};

export const FLEET_ROW_FIELDS = [
  'session', 'alias', 'short', 'machine', 'project', 'project_id', 'project_kind',
  'kind', 'opened', 'thread', 'former', 'origin', 'by_machine', 'first_joined', 'seat',
  'state', 'state_age', 'released', 'charge', 'charge_age', 'status', 'summary', 'summary_age',
  'channels', 'owners',
] as const;
// `origin` keeps `kind` and `spawnerSession` alone, as sminos gave them (already null where its audience withholds the
// spawner); `seat` keeps `created` alone; `summary` is sminos's object of strings.

/** A `channel` record's body. Its envelope: id, the channel's id; whose, { of: 'machine' }; lapses null; no bytes; no notice. */
export type ChannelBody = {
  v: 1;
  id: string;
  name: string;
  /** The last lead event this machine's copy honours; null: the copy cannot say. `thread` null with `cut` false: the lead was cleared. */
  lead: { thread: string | null; cut: boolean; ts: string; seq: number } | null;
  /** The last honoured pin or unpin of each machine. `person`: the machine whose person wrote it; null for a member's. */
  pins: Array<{ machine: string; op: 'add' | 'remove'; id: string | null; person: string | null; ts: string; seq: number }>;
  /** The requests this machine wrote (`mine`), with what became of each. */
  requests: Array<{ id: string; op: 'add' | 'remove'; thread: string | null; ts: string | null; state: 'pending' | 'applied' | 'refused' | 'duplicate' | 'withheld'; reason: string | null }>;
  /** The pool's machines devcloud answered for. `owner`: the owning thread's id, where open. */
  hosts: Array<{ machine: string; adopted: boolean; provider: string | null; created: number | null; spent: number | null; currency: string | null; owner: string | null }>;
};

export function fleetRow(raw: unknown): FleetRow | null;                                  // F3
export function cutChannel(shown: unknown, open: ReadonlySet<string>): ChannelBody | null; // F5; `open`: open sessions' thread ids
```

Each body has a zod schema beside it, closed, which the reader holds its output to and FV4 reads with.

### The merge (`src/shared/fleet/merge.ts`)

```ts
export type FleetCopy = { machine: MachineRef; sessions: SessionBody[]; channels: ChannelBody[] };   // what one reader may read of one machine
export type FleetChannel = {
  id: string; name: string | null;
  members: Array<{ machine: MachineRef; session: string }>;
  lead: { thread: string | null; cut: boolean } | null;
  pinned: string[];                                    // machines whose newest pin event is an add
  requests: ChannelBody['requests'];
  hosts: ChannelBody['hosts'];
};
export function mergeFleet(copies: readonly FleetCopy[]): { sessions: Array<{ machine: MachineRef; body: SessionBody }>; channels: FleetChannel[] };
```

- A channel exists where a session's row lists it or a `channel` record names it. Its members are the sessions whose row lists it, and nothing else. Its name is a record's; where records disagree, the one from the lowest machine ref; null with no record.
- The lead: of the records' leads, the one newest by `ts`, then `seq`; of two that are equal, the one that is not cut. A newest lead that is cleared is no lead.
- A pin: for each machine's name, without regard to case, the event newest by `ts`, then `seq`.
- A request: one for each `id`; a state that is not `pending` over one that is; a thread from whichever copy has one.
- A host: one for each machine's name; from the lowest machine ref that has it.
- `sessions` lists each session once, whatever the number of its channels; a session is one machine's, so the same id on two machines is two sessions.

### The machine's side (`src/services/channels/`, `src/shared/fleet/source.ts`, `src/mawsd/fleet-seam.ts`)

```ts
// src/services/channels/service.ts
export interface ChannelsService {
  show(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }>;
  act(line: string, token: string): Promise<{ started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string }>;
  doorSet(): Promise<{ is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' }>;
  stop(): void;
}
// token: the installed sminos's version as its manifest states it, so a changed sminos is a changed door; `act` runs the
// door only where the sminos it finds has the token whose set admitted the line, else answers { started: false }

// src/shared/fleet/source.ts: what the endpoint's kinds ask of mawsd; each call loads the spine as an event and never throws.
export type FleetListing = { ok: true; readAt: string; rows: readonly unknown[] } | { ok: false; why: string };   // `why`: the listing service's word
export interface FleetSource {
  fresh(): Promise<FleetListing>;                       // PeersListingService.fresh(), unheld: a read that starts after the call
  channel(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }>;
  act(line: string, token: string): Promise<{ started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string }>;   // token: doorSet()'s, as admitted
  doorSet(): Promise<{ is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' }>;
}

// src/shared/fleet/timing.ts
export const FLEET_TIMING = {
  settleMs: 2_000,        // a burst of changes is one read
  churnMs: 300_000,       // a state-only change is let through at most once in this, and trailed once after it
  channelMs: 3_600_000,   // a channel's kept copy older than this is shown again at the end of a session read
  arrivalMs: 15_000,      // a session held with no row yet is read for again
  linkWaitMs: 10_000,     // a read waits this long for sminos's restatement before it answers null
  rowsMs: 60_000,         // rows the reader holds are read again past this age
  steadyMs: 90_000,       // F3: how far an implied moment may move and still be the one last sent
  showMs: 60_000, actMs: 60_000, setMs: 15_000,
} as const;
```

*The reading (M1) and the count (M2) are written here when taken:* the listing's median, each channel's, the number of channels, the constants as set, and the count's two numbers.

**The reading (M1, 2026-12-04),** on one of the owner's Macs at an ordinary load, sminos 1.84.0, each command under `nice` with the parent session's variables removed, user plus system CPU seconds, three runs each:

- `sminos list --org --json`: 1.61, 1.64, 1.66; **median 1.64 s** (154 rows, 133 of them local).
- Channels a local row lists: **none**. The four channels this machine's sminos knows had all been left here, so `channel show <id> --json` was read on those four instead: medians **1.66, 1.66, 1.63 and 1.84 s**. A show costs about what the listing costs, whether or not this machine has a member in the channel; it is the org-wide roster read, not the channel's size. A failing show (an unknown id, exit 4) still costs 0.3 s.
- `sminos channel act --set`: `{"v":1,"door":"channel-act","set":1,"acts":["add","remove","pin","unpin","retire","create"]}`, exit 0, as expected: set 2 is not yet published.
- **The bound holds, and the constants stand as written.** With this machine's channels (none): 13 × 1.64 = 21.3 s of the hour's 36. At the count's eight channels and the four channels' readings (1.63 to 1.84 s), 21.3 + 13.0 to 14.7 = 34.3 to 36.0 s: at the edge, so a machine with more than about eight channels under continuous churn, or a slower one, is where the bound would first be met (M2's count is where this is seen again). Being near it is not a wrong effect, and the rule and the constants stay as written (the dispatching session, 2026-12-04). *The lever before `churnMs`:* a channel show costs a roster read, so one `channel show` over several channels with one roster read (doperpowers #759) makes a `channel` read one command; when it lands FV2 makes one call per read. `channelMs` barely helps, since each channel is already shown at most once in it.
- **Shapes, compared by key path and type:** the listing's rows are as `fleetRow` reads them: each `*_age` a number of seconds or null, `summary` an object of strings or null, `owners` a list of strings or null, `origin` with `requester` beside `kind` and `spawnerSession` (not carried), `seat` with many keys (only `created` is carried), and the fields F3 leaves out (`cwd`, `repo`, `branch`, `worktree`, `engine`, `by`, `name_source`, `charge_source`, `active_age`). No row was `released` or listed `channels`, so those two were taken from sminos's `member_json`. Of `channel show`'s, `id`, `name`, `members`, `pool`, `pins` and each request's `id`, `op`, `thread`, `session`, `target`, `by`, `ts`, `state`, `reason`, `machine` and `mine` were seen as `cutChannel` reads them; `lead_event`, a pin's fields and `pool[].vm` were in none of the copies held, so their shapes are read from sminos's `show` as published (`sminos_channels.py`), which `cutChannel`'s suite writes out. No shape here differs from what this document says.

**The count (M2, 2026-12-04),** `test/endpoint/fleet-count.test.ts` on an injected clock, the store's engine and both kinds at their real timings (`FLEET_TIMING`, `STORE_TIMING`) against H2's double, twenty sessions in eight channels, a call of the source counted as a command and a load of the spine:

- Once a first read has settled, the hour in which every session changes state every ten seconds: **12 runs of the listing** (one each `churnMs`), and **2 more** trailing its last change (the read that lets the last change through and its trailing read, both within 2 × `churnMs` after it). The eight channels are **shown once each** in all of it, by the hourly refresh at the end of the first session read past `channelMs`; no channel is shown otherwise.
- The hour after those trailing reads, with nothing moving: **no command, no load of the spine** (the slow pass's stamps alone).
- **The bound holds, and the constants stand.** Any hour of continuous churn holds at most 13 listing runs (12 in the hour measured); 13 × 1.64 s plus the eight channels' readings once (13.0 to 14.7 s) is 34.3 to 36.0 s, the edge M1's reading found, and 12 runs give 32.7 to 34.4 s. The same suite holds the case where the machine's states come back to the mark last let through just as its trailing read is due (two states, every session in step): the table as first written let that next change through at once, 17 runs in the hour; M2's reader counts the gap from the trailing read (M2's report, decision on the churn), and the case holds at 12.

### The pace (`src/endpoint/fleet/`), kept in `fleet-kept.json`

    kept = { v: 1,
             of:      the enrollment it was made under, as store-synced.json names one,
             churn:   { value: string, at: number, trail: number | null },   // the churn mark last let through, when, and when its trailing read is due
             owed:    { session: number, channel: number },                  // counters; each only rises
             basis:   string,                                                // the digest the last channel read was made from
             sessions: { [session]: { digest, read_at, state_age, charge_age, summary_age, appSessionId } },   // digest: the row last sent less its ages (F3's steadying)
             seen:     { [session]: { thread, at, status, live, past } },    // F3: first sight on its thread, the status then, when last live, the threads it left
             channels: { [id]: { shownAt: number, shown: object } },
             follow:   { session, channel, arrivals: { [session]: tries }, shows } }   // the follow-ups owed, so a restart owes them

    U  = digest of, for every session the endpoint holds, sorted: its id, lane, access, resolved owners, channels, resolved appSessionId;
         and the machine's owners
    C  = digest of, for the same sessions: state, alias, project, title
    O  = digest of, for every session the endpoint holds that is not private and whose own owners name `@machine`, sorted: its id and channels

All three are computed from `rl10.members` (`sessions()`, `get`, `recordOf`, `memberChannels`, `appSessionId`) and the head, with no spine. A session's resolved `appSessionId` is the endpoint's join, else the one kept. The reader also keeps, in memory: **linked**, its own word (M2: false from a link's end or a restatement's opening, true once a restatement is done); and `N`, a number it raises whenever `U` or `O` is seen to differ from what it was at the telling before (at each `onSeen` telling and each change of the head, so a change that is undone raises it twice), whenever linked turns, and at `acted`. A change of state alone raises nothing.

| when | what the reader does |
|---|---|
| `session.stamp()` | not linked: null. Else, in this order: where `churn.trail` is due, add one to `owed.session`, and take `C` as `churn.value` and `now` as `churn.at`, with `now + churnMs` as `churn.trail` where `C` is not the value it replaces, else none (the trailing read restarts the gap: a machine whose states come back to the mark last let through would otherwise let the next change through at once, and M2's count measured 17 runs against 13); otherwise, where `now - churn.at >= churnMs` and `C` is not `churn.value`, take `C` as `churn.value`, `now` as `churn.at` and `now + churnMs` as `churn.trail`; answer `U`, `churn.value` and `owed.session` joined. With nothing kept, `churn` starts as `C` now, with no trail |
| `C` is not `churn.value` and the gap is not over | one timer for `churn.at + churnMs`, which tells `session`'s watch |
| `churn.trail` is set | one timer for it, which tells `session`'s watch |
| `channel.stamp()` | not linked: null. Else `O` and `owed.channel` joined |
| a `session` read ends | the steadied ages and `appSessionId`s kept. Where the digest of what the channel records are made from (each open session's thread id and channels) is not `basis`, or a kept channel's `shownAt` is older than `channelMs`: add one to `owed.channel` and tell `channel`'s watch. Where a held session that would be sent has no row, or a sent lane A session's row lists other channels than the endpoint's record of it: a timer for `arrivalMs` that adds one to `owed.session` (twice at most for one session) |
| a `channel` read ends | `basis` taken; each channel shown in it kept with `shownAt`; a kept channel no open session lists dropped. Where a channel could not be shown and none was kept: a timer, `arrivalMs` at first and doubling to `channelMs`, that adds one to `owed.channel` |
| `acted(channel)` (M3: the door applied an act, or wrote its request) | one added to `owed.session` and one to `owed.channel`; where a channel is named and a copy of it is kept, its `shownAt` set to 0; both watches told after `settleMs`. A channel a create made has no copy and is shown as one new to the set |
| the enrollment changes | everything in memory dropped, timers among it; an awaiting read answers null; the kept file of the enrollment before is nothing held |

A `channel` read shows a channel that has no kept copy, or whose `shownAt` is 0 or older than `channelMs`, one at a time; every other channel is made from its kept copy. *The rows a read may use* (F8): the reader tags each ask of `fresh()` with `N` as it is when the ask starts, and holds one ask at a time. A read, and `ask()`, use the rows in hand only where their tag is `N` now and they are under `rowsMs` old; otherwise they join the ask in flight where its tag is `N` now, and start one where it is not. A read whose rows' tag is not `N` in its synchronous step answers null. Both reads make their records in one synchronous step (F8) and write the kept file after it. Under continuous change of state this gives one listing run each `churnMs`, the trailing read and the next release falling together.

### The threads' source and the channel's standing (`src/endpoint/channel-standing.ts`)

```ts
/** What the standing reads of the machine's threads; the reader of src/endpoint/fleet/ fills it. */
export interface ThreadSource {
  /** Makes `of` answer from a listing begun after the endpoint's sessions and sminos's link last moved (the pace's
   *  rule for rows). Rejects ChannelUnavailable while sminos is not linked, and when the listing cannot be read. */
  ask(): Promise<void>;
  /** Null while the reader is not linked (the pace's word: a link ended, or a restatement not yet done), read in the
   *  step that asks: the endpoint's records are then what the link left behind, and prove nothing. Null too while the
   *  listing in hand is not of the present `N` (a change came after `ask()` settled); `of` then answers null. Else a mark of `N`
   *  and of which listing `of` answers from: it moves whenever either does. */
  mark(): string | null;
  /** The session this machine's listing holds for the thread: the one local row, not ended, whose `thread` it is. Null: none, or more than one. */
  of(thread: string): { session: string } | null;
}
export type ChannelStandingContext = {
  ranks(member: string): Promise<SessionRanks>;
  threads: ThreadSource;
  /** The lane the endpoint's own record gives the session (`rl10.members`); null: it holds none. */
  lane(session: string): 'A' | 'B' | null;
};
export type ChannelVerdict = { is: 'holds' } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
export type ChannelStanding = (target: { thread: string; session: string; machine?: true }) => ChannelVerdict;
export class ChannelUnavailable extends Error {}
export function prepareChannelStanding(member: string, ctx: ChannelStandingContext): Promise<ChannelStanding>;   // ranks, then ask(), then mark() taken
```

The step, in this order, the first that answers:

| what the step finds | verdict | at `press-check.ts` |
|---|---|---|
| the ranks are no longer current | `moved` | prepared again once, every check of `unmoved()` made again; a second `moved` is a wait |
| `mark()` is null (sminos is not linked in this step) | `unavailable` | wait, `channel-unavailable` |
| `mark()` is not the one taken at the preparation (a session came, went or changed owners, lane or channels; the link ended and came back; another listing) | `moved` | as above |
| `of(thread)` is null, or names another session than the target's | `lost` | `not-theirs`, detail `channel` |
| `lane(session)` is `'B'` | `lost` | the same |
| `lane(session)` is null | `unavailable` | wait: the listing is ahead of the endpoint's records |
| `SessionRanks.owns` is absent, or false for `{ target: { lane: 'A', session } }` (it reads the endpoint's record as it is in that step) | `lost` | `not-theirs`, detail `channel` |
| `machine` is set and `ownsMachine()` is false | `lost` | the same |
| otherwise | `holds` | the press goes on; nothing is added to `DoorContext` |

`prepareChannelStanding`'s `ChannelUnavailable` is the same wait. `PressCheckContext` gains `channel?: ChannelStandingContext`; with none, a channel target waits `channel-unavailable`.

### The target (`src/endpoint/store/kind.ts`)

```ts
export type PressTarget =
  | { of: 'machine' }
  | { of: 'sheet'; session: string }
  | { of: 'channel'; thread: string; session: string; machine?: true };
  // an owner of the session this machine holds for the thread, which must be `session`; with `machine`, an owner of the machine too
```

### A press of kind `channel`, and what the door's run becomes

| act | the line (the door's set 2) | target |
|---|---|---|
| `add`, `remove` | `v`, `key`, `act`, `channel`, `thread`, `session` | `{ of: 'channel', thread, session }` |
| `retire` | `v`, `key`, `act`, `thread`, `session` | the same |
| `create` | `v`, `key`, `act`, `name`, `thread`, `session` | `{ of: 'channel', thread, session, machine: true }` |
| `pin`, `unpin` | `v`, `key`, `act`, `channel`, `machine` | `{ of: 'machine' }` |

`session` is the thread's session as the page drew it, from the `session` record whose row's `thread` the line names. A press's `bound` is null: the line carries what the owner was shown.

| the door's run | `DoorAnswer` |
|---|---|
| exit 0, and standard output is one line that is a verdict of the set under the line's `key` | `receipt`, the verdict as printed |
| exit 0 with anything else on standard output | `wait` (logged once a press): never a receipt the door did not print |
| exit 2 | `refusal`, `malformed`: the door took the line for no line, and nothing was applied |
| exit 75, exit 1, a timeout, a run that did not start | `wait`: the key is as it was, and the same line again answers its first verdict |
| exit 3 | `wait`, logged: the run kept a session's variable, which is a defect here |

The `channel` kind's status: `on` by F2; `set` the door's set number where `doorSet()` answered `set` at the last read, else null, so a page offers an act on a thread only at 3 or above; `private` empty. The `session` kind's: `on` by F2; `set` null; `private` by F4.

### Test support

- `test/endpoint/store-hub.ts`, `store-rig.ts`, `store-press-rig.ts`: H2's double of the hub and its two rigs, which M2 and M3 drive with the two kinds in place of the test kind. A stand-in for `FleetSource` and for the endpoint's records, edited by the suite, gives the reader its inputs.
- The scripted sminos (M1 for the service's suite, grown in M4): a script named in `MAWS_SMINOS_CLI` over a scratch `SMINOS_HOME`, in the manner of `test/support/fake-sminos-board.mjs`. It prints a listing and each channel's `channel show` object from files the suite writes, appends every run's arguments to a file (the count of acceptance 8), and for `channel act` keeps a ledger: a line's key applied once, its first verdict answered again, a barrier file at which it waits before it resolves the thread and another between applying and printing. It plays set 3: it refuses, in a verdict, a line whose `session` is not the session its listing file holds for the thread when it resolves it, and a retire takes its thread out of the listing file. Its other verdicts are the pinned set's examples. Beside it in M4, sminos's side of RL10 as `test/support/sminos-frames.ts` and the endpoint's local suites stand it in: `member` frames with owners and access, `gone`, `restated`.
- From H1 as landed: the scripted member, and the local runner's store.

## Limits

Each is a staleness or a refusal the owner can see, accepted here with its reason; M4 writes each into `docs/tech-debt-tracker.md`'s table with what would close it.

- **A session's state on the page can be five minutes old on an awake Mac.** F7 lets a state-only change through once in `churnMs`. *Closes with:* state taken live from the endpoint's records between listing reads.
- **A lead, a pin or a request made at a terminal reaches the page at that machine's next channel read,** which a change of membership, an act from the page, or the hourly refresh after a session read brings; on a machine where nothing else moves it waits. Another machine that carries the channel's log and reads sooner shows it first, since the newest event wins. *Closes with:* the endpoint's log relay telling the reader that a channel event passed.
- **A request this machine wrote for a thread of another machine is carried with no thread** (F5). The page shows its fate by its id.
- **A channel whose `channel show` keeps failing has an old record, or none,** while its members still show from their sessions' records.
- **An applied retire whose answer was lost reads `not-theirs`.** The daemon dies after the door retired a thread and before the answer was kept; handed again, the press is judged first (H2's order: who, then the key), the thread is in no listing any more, and the refusal is kept without the door being asked. Nothing is applied twice, and the copy shows the thread gone; the answer is wrong. No act but retire removes what its own standing is judged on. *Closes with:* a lookup at the door that applies nothing, which FV3 chose not to have (its K7), and the engine asking it before it keeps a refusal.
- **Taking `MAWS_FLEET_STORE` away after it was `1` leaves the machine's last copy at the hub** until the hub's thirty days of silence; `0` withdraws it (F2).
- **An owner changed in the moment between the last check and the door's write is not seen.** The session is the same, so the door's bound passes. The store's section 5 judges a press as its line is handed to the door, for every kind, and nothing after that step is MAWS's to hold. *Closes with:* the door taking the record's policy revision as judged and refusing another, a third thing a later set could carry.
- **A request that settles after its channel was last shown reads `pending` until that channel is shown again;** on a Mac where nothing else moves, it waits. The thread's own record shows whether it is in the channel.
- **A hosted `channel` record is dropped when its kept copy was lost and its `channel show` fails,** and comes back at the next show that works (F8).
- **A press on a thread whose seat was refilled since the page drew it is refused `not-theirs`,** in the same word as a member who owns nothing; the page reads the copy again and shows the thread's present session.
- **A press waits, and is tried again until the hub expires it, while the machine's listing cannot be read** (no sminos, one below the floor, a command that times out).
- **The channels service's deadline bounds the command's run, not the search for the command** (M1's review). A stalled lookup of where sminos is installed leaves a `show`, an `act` or a `doorSet()` unanswered past its budget, and a call waiting on that lookup can start after `stop()`; the door's key makes a late act a repeat of its first verdict, never a second application. *Closes with:* the lookup raced against the deadline and `stop` checked before the run, as the board's service does.
- **A failure to find the command is answered as `none`** (M1's review), so the press handed in that moment is `old-door` rather than a wait. It is not kept: the command is looked for again at every call, and only a door's own exit 2 is kept, for that installed sminos; the next press finds it. *Closes with:* `none` kept for a command that is not installed or a door that exits 2, every other failure `unknown`.
- **A read whose `N` moved under it answers null, and the engine backs that stamp off** (M2's review; 5 s at first, as H2 backs off a read that gave nothing, with one log line). The change that moved `N` wakes a new pass, so the update is late, never lost; a state that comes back to the stale stamp within the backoff waits it out. *Closes with:* the engine telling a deliberate null from a failed read, which is H2's.
- **The channel kind's door set can be stale on a quiet machine** (the branch review): the status says the set read at the last channel read, so after an upgrade the page hides an act on a thread that admission, which reads the door live, would take. In `docs/tech-debt-tracker.md`. *Closes with:* a change of the installed sminos's token moving the channel kind's stamp.
- **Losing `fleet-kept.json` costs one read that shows every channel and may send every session's record again.**
- **The gate proves the acts against a scripted door.** A real `sminos channel act` and a real `channel show` are first met in M1's reading, by shape, and end to end at FV4's sitting. The door's refusal of a refilled seat (F9) is sminos's to prove, in its own suite.
- **A session's summary, aged works-on line and status are null until it writes them again after the reader first sees it on its thread** (F3): a session first seen with the switch on, or after `fleet-kept.json` was lost, shows none, and a summary written just before the first read waits for the next write. Each shows as a missing field, never as another session's. *Closes with:* sminos naming the session that wrote each such field (doperpowers #765).
- **A spawner on another machine is sent as sminos gave it** (F3), by sminos's audience rule and not the store's.
- **No machine switch for one kind alone** (F2).

## For the composite's writer

Sentences of `2026-11-28-fleet-view-design.md` at the parent pin that this child's work makes false or incomplete, each with the replacement proposed. None is edited from here.

1. **D12, "The kind", and its table's heading** (binding; ruled by the composite's writer on 2026-12-04). *Proposed:* "Two kinds, `session` and `channel`, since everything the hub does is per kind. A session's record is its owners'; a channel's is the owners' of the machine that sent it. The owner's acts are presses of `channel`."
2. **D12's table, "its reader", "(sminos 1.78.0 or later)".** *Proposed:* "from a sminos at Peers' floor or above (`PEERS_SMINOS_FLOOR`, the release that carries `by_machine`; 1.83.0), which the listing service enforces; `channel show`'s events need 1.80.0, and the door is asked its set, 3 or above for an act on a thread (add, remove, retire, create)."
3. **D12's table, "a record is".** *Proposed additions:* "The row is carried by an allowlist of sminos's fields, with three things beside it that are not sminos's: `read_at`, from which each age counts back; `lane`; and `appSessionId`. A channel's record carries no member, no count of members, no writer that is not a person's, and a thread's id only where that thread is an open session of the sending machine: one whose record is sent and whose own owners name `@machine`, so that whoever comes to own the machine while it sleeps owns that session too. The `session` kind's status counts private sessions by owner set, as the store's section 6 has it. A field sminos draws from the thread's other sessions (the summary, the works-on line, the status, the first join) is sent only where it was written since the machine first saw this session on its thread and every session seen on the thread since is sent with owners covering this record's; so a refilled seat, or any session at the first switch-on, shows no summary until its occupant writes again (doperpowers #765, rows naming the session that wrote each, lifts this)."
4. **D12, "When it syncs", "FV2 measures the cost and settles the trigger".** *Proposed:* "A change of the set of sessions, or of a session's lane, access, owners or channels, is read for within seconds. A change of state alone is read for at most once in five minutes, with one read trailing it. A channel is shown again when its membership moves, when the page's act reached it, or hourly after a session read. The commands cost under 1% of one core averaged over an hour, and nothing while nothing moves. So a state on the page can be five minutes old on an awake Mac, and a lead or pin typed at a terminal waits for that machine's next channel read."
5. **D12, the advisory merge.** *Proposed:* "settled as `mergeFleet` in `src/shared/fleet/merge.ts`, which FV2 builds and FV4 consumes", with the six rules under this document's Interfaces.
6. **D12, "Who may press each act", "The machine checks this when the press arrives and again at the door, as for every kind".** *Proposed:* "The store's press check judges a target of its own for these acts (ruled by the store's holder on 2026-12-04): the member must own the session this machine holds for the thread, by the machine's own listing and record, and that session must be the one the press's line says the owner was shown; a session MAWS runs is refused. It is judged when the press is handed and again in the step before the door, and the door refuses a thread that is another session by then."
7. **V4, the door's lines** (taken by its owner on 2026-12-04, as sminos's set 2). *Proposed:* "add, remove and create carry `session` as retire does, required; the door refuses a thread whose current session is another, at once and when it carries a request later, in words that name nothing of the present occupant; `--set` says 3, and a request carried later by a sminos below set 2 is not placed (doperpowers #763, which closes the gap set 2 as published at `eb3f5b5ad` left: an older carrier carried a bound request unbound). A press carries one line and a null bound, and FV2 takes an act on a thread only at set 3 or above." And where D12 says of the spawner "FV2 uploads the field as given": "FV2 nulls a spawner of its own machine that is not sent, or whose owners do not hold every owner of the spawned session's record; a spawner on another machine is uploaded as given."
8. **FV2's acceptance, "for a session whose owners differ from its machine's, the bytes uploaded hold nothing of it, its channels' records included".** D12's table sends such a session's record to its own owners. *Proposed:* "after a session turns private the bytes uploaded hold nothing of it, its channels' records included; and for a session whose owners differ from its machine's, the channels' records, which the machine's owners read, hold nothing of it." And add the clause the Peers spec's writer asked for: "nothing of another machine's row is uploaded." And to the acts' clause: "an applied retire whose answer was lost before it was kept may read `not-theirs`" (Limits).
9. **FV2's edges, "blocked-by H2 (the engine); blocked-by FV3 for the acts".** *Proposed addition:* "its acceptance on the hub's local runner waits for the store's H1; it lands in two parts where H1 is late, the first behind a switch that is off; its acts on a thread wait for sminos's set 2."
10. **A request's expiry, for FV4.** From set 3 (sminos 1.88.0), `channel show --json` stops listing a request past its lifetime (seven days by default) whatever became of it. *Proposed,* in FV4's acceptance: "a request the copy no longer lists is unknown, not failed: the page reads the thread's membership, or offers to press again."
11. **The cut, FV4's directory.** FV2 writes the first files of `src/shared/fleet/` (the records' shapes, the cut, the merge, the acts' guards). *Proposed:* say so under FV4's purpose.

For two other documents, through the dispatching session: the store's Z6 gains the third target and its standing (the store's holder writes it); the Peers spec's §5, "FV2's sync will hold it in process while the store is on", becomes "FV2's sync asks it at each of its reads and holds nothing" (its writer has taken it).

## Outcomes & Retrospective

Pending: written when the branch review is clean and the acceptance has run.
