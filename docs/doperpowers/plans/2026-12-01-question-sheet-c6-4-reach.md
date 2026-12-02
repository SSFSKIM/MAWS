# Question sheet, C6.4 — reach, and a session under SSH: execution (2026-12-01)

> **Composite:** `docs/doperpowers/specs/2026-11-28-question-sheet-c6-remote-design.md`, child **C6.4** (Reach, and a session under SSH). **Parent pin:** `ed0b7a8a8` (master, merged at the landing; the composite's text is #942's, `b765b7d66`, unchanged since, which took every entry of this document's last section into the composite and its parent; first written against `59c9c2a82`). **Ticket:** MAWS board #902, under #871. The child's section in the composite ("### C6.4: Reach, and a session under SSH") is its spec. The composite's section 7 is its design, binding where marked, with the writer's two rulings of 2026-12-01 in it (the choice learns a session's project and privacy from sminos's own facts; the set's next version takes what was held for it, where that is free). Section 6 is read for the link's address and the capability `rl2.sheet-cards`, both as C6.3 built them. The composite's parent, `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, is read for its §7 (the registration and the start choice), §8.3 (the terminal's line) and its contracts X3, X4, X6 and X7. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones, and nothing of the design.
>
> **Two repositories.** MAWS (this one) and doperpowers, whose `sminos/` plugin holds the start choice, both readers of a registration and the published set. A path that begins `sminos/` is doperpowers'; every other path is MAWS's.
>
> **Written against:** MAWS at `59c9c2a82` (its code is master's at `03aef0053`, C6.3 landed), and doperpowers `origin/main` at `05d571a95` (sminos 1.71.0). Every fact below about what exists was read there and names its file and symbol.
>
> **Read before M1:** the composite's section 7 and its C6.4 section; the parent's §7; `sminos/types/sheet/README.md`; `sminos/hooks/mods/CLAUDE.md` and `sminos/skills/sminos/scripts/CLAUDE.md`. **Before M2:** C6.3's execution document, `docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md`, for its V10, V24 and its "Facts of the code at the pin"; the opening comments of `src/endpoint/endpoint.ts`, `src/endpoint/hub-link.ts`, `src/mawsd/sheet-page/registration.ts`, `confined-file.ts`, `src/mawsd/sheet-seam.ts` and `sheet-watch.ts`; `test/fixtures/sheet/PROVENANCE.md`. **Before M3:** the head comment of `test/live/sheet-phone.live.test.ts` and `apps/sheet-page/e2e/live.ts`.

After this child, a Mac that can carry a session's sheet to the phone says so in a file sminos reads, and a person who starts a terminal session on that Mac over SSH, with the sheet's setting on, gets the sheet where the phone has a card for that session: the line above the prompt links to the session's sheet in the phone's web app, and the question is answered there. A session the phone cannot reach (its project is not one the Mac relays, or the session is private) keeps today's question tool and its dialog in the terminal, which works over SSH today.

Nothing in use changes: with the setting off every session has today's tool; a session at the Mac itself still gets the local page; and an older plugin beside a newer MAWS, or a newer plugin beside an older MAWS, has today's tool under SSH.

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite, cut into clauses under "The acceptance, by clause".

## Progress

- [x] (2026-12-01) This document written against MAWS `59c9c2a82` and doperpowers `05d571a95`.
- [x] (2026-12-01) The document's buildability review: eleven findings, nine taken by rule (the spine held by an older app; the moments the endpoint judges at; unknown told from absent in the facts; the facts bounded apart from the drain's answer; the steer's second test; the launch cache's write; K12's wording; the rollout's order; the rig's invocation) and two weighed and declined in R2 and R6 (a registration matched to sminos's endpoint identity; a loopback hub left out).
- [x] (2026-12-01) One narrow re-check of that repair: six findings, four taken (the drain rule on every probe; the sink's type and R6's opening; what the facts' resolvers write; the spine's veto cut to `yielded`, since `refused` has no event at its end) and two declined in R10 and R6 (strict reads inside sminos's shared resolvers; a judged moment at an enrolment's replacement). It is the document's last review: the milestones' task reviews and the branch reviews check it from here.
- [x] (2026-12-01) Refresh before M1: re-pinned to master `b765b7d66` (#942, the writer's revision at `c74fbd4d2`), which took all eight entries of "For the composite's writer" as proposed, `delivered` held again and R9's consequence ruled as written; both owner calls of that section are settled (R9 by the writer's text, R15's US$0.25 approved by the dispatcher). doperpowers `origin/main` moved from `05d571a95` to `72d02f018`, which changes none of the files M1 touches but `sminos/.claude-plugin/plugin.json` (sminos 1.71.1).
- [x] (2026-12-01) Re-pinned to master `676cad4de`: the parent composite gained child C8 (the sheet follows a moved conversation, doperpowers#700), which comes after C6.4 and names the set's version after this child's 2 for its own fields; nothing of C6.4 changes, and version 2 stays as §S2 has it.
- [x] (2026-12-01) M1 — sminos: the set at version 2, both readers, the choice under SSH (doperpowers; one pull request, merged). Merged as doperpowers `d2e1c5e9ff2a294d017c862231fd11c5b709a1ef` (PR #702), sminos 1.73.0, set version 2, digest `d7f861f45ab418fbd944638d8c2e34e22a066aadd96e08b2031ec512d98874e3`; its first parent, M3's `<old>`, is `7802e4bc967a5bd242888818690238aa7d8f8215`.
  - [x] (2026-12-01) Built, task-reviewed and branch-reviewed (medium) clean after two fix waves, all in `reach_facts`'s boundary: a pending launch claimed between two reads re-reads the record; the 5 s bound is a `BaseException` a resolver's `except Exception` cannot swallow; in its own reads only ENOENT is absent (an inaccessible path, a dangling pending link are unknown); a version-2 file is taken only under `<name>.json`. Recorded, not fixed: on `/clear` with the classic hook first, the facts are erased until the next step (the line falls to `sminos sheet show` meanwhile). doperpowers PR #702 at `70da26475`, sminos 1.73.0, the set's digest `d7f861f45ab418fbd944638d8c2e34e22a066aadd96e08b2031ec512d98874e3`; awaiting the dispatcher's merge.
- [x] (2026-12-02) M2 — MAWS: the pin moved to the set at version 2, and the endpoint's second registration. `be8da7231`..`1f90da33c`, task-reviewed clean after one fix wave: `HubLink` tells no `welcome` for an attempt its project replay ended (an overflow during the replay had set `connected` true again and kept the file renewed); the schema helper checks every keyword, under `items` too, before the value; an explicit no-sink negative. Class 1a, `e2e:remote` and `e2e:lane-a` green on `1f90da33c`; `e2e:daemon-idle-enrolled` green on `187bf583e` and, on `1f90da33c`, within budget three times but ruled invalid by the Mac's load each time, so it is owed a valid run at the landing's `--gates all`.
- [x] (2026-12-02) M3 — Live on the second Mac over a real SSH connection, the acceptance as written, the record.
  - [x] (2026-12-02) The rig (`86eea852a`..`6a31a9489`) and the first passing live run on `bedbc3929`.
  - [x] (2026-12-02) The M3 task review and the whole-branch review (medium) in one fix wave, `4f04692ff`..`e0284830a`: a yield withdraws the cards file when it begins (R6, §S4); the rig's assertions, admission and teardown tightened ("As run"); two findings recorded in the tracker (an RL10 connection replaced behind a frame in flight keeps the old list until it settles; a development daemon's cold spine with a bundle rebuilt in place keeps the file renewed). Built, run live and gated on `e0284830a`; US$0.0310 of the cap spent over seven runs. One narrow re-review of each: both closed what they had raised and found the same new hazard, the hop's listener read by a pid it might no longer hold, fixed with the admission's own diagnostics and the tracker's `refused` row (`099cad559`); master `ed0b7a8a8` merged (`3ce4011b3`).
- [ ] The MAWS landing (M2 and M3's rig, one pull request).

## Words this document adds

- **The cards registration.** The second registration the composite's section 7 names: the file `<sminos home>/sheet/surfaces/<name>.json` with `v: 2` and `reach: remote`, written by the endpoint (§S1, §S4). `mawsd`'s own, written by the local page's server with `v: 1` and `reach: local`, is **the page registration** and is not changed by this child.
- **Reaches.** A cards registration reaches a session when the session is not private and its project's id is one the registration names. It is the condition the endpoint lists a session under (`Listings.qualifies`, `src/endpoint/listings.ts`), read from sminos's side.
- **The facts.** What sminos knows, in the reading process and at that moment, of a session's project id and of whether the session is private (§S3, `reach_facts`).
- **The hop.** The SSH connection the live run starts its terminal sessions through (R14).
- **The set.** `sminos/types/sheet/`, the published contract MAWS pins as `test/fixtures/sheet/set/`.

## Verification

- This document: the buildability review (the composite's Verification), once, and one narrow re-check of its repair.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M1 is reviewed and merged before M2 starts (M2 pins M1's merge commit); M2 is reviewed before M3 runs on its head.
- **The doperpowers branch** (M1's pull request): doperpowers:review-code at **medium**. It changes which question tool a session takes, but only for a session under SSH with the opt-in setting on, and it widens no trust boundary: a registration is a file of the person's own account. The review's lens: whether any path lets a session take the sheet under SSH where the phone has no card for it, and whether a version-1 file or a session not under SSH is treated differently than before.
- **The MAWS branch** (M2 and M3's rig): doperpowers:review-code at **medium**. It adds no command, no capability and no class, and what it writes is the machine's own ref and project ids into a 0600 file of the same account; the high rung the composite gave C6.1 and C6.3 was for what crosses the endpoint, and nothing new crosses it here. The lens: whether the file can be alive while the endpoint cannot carry a sheet to the phone, and whether it can outlive what it describes by more than R6's bounds.
- A fix made after either branch review is reviewed at the same rung, once, narrowly.

## Constraints on every milestone

**Before the first command, in every brief made from this document.** The machine an executor works on is kept clean, and a brief says so in its first lines, above the task: nothing is installed there (no `pnpm install`, `npm i`, `bun install`, no browser or engine download), nothing is built there, and no test runner, Electron app, `mawsd`, hub, engine or `claude plugin test` is started there. MAWS's tests, RED included, run only through `scripts/ci-gate.sh` on a pushed commit (a throwaway commit for RED). doperpowers' gates run through its ci-kit (`ci-gate` from the worktree); one focused Python test file may be run in place while iterating, since it installs nothing and starts no engine, and the mods' suite runs through the gate only. Everything that needs a Mac (an Electron e2e group, a measured bound, the live run) goes to the second Mac. C6.3's retrospective records what happens otherwise: a worker whose constraint stood among the others installed the tree's dependencies on its first test run.

**Binding inheritance.**

- The engine is unmodified (charter D-1). Nothing here touches it.
- The composite's section 7, as marked: `mawsd`'s registration stays `local`; the second is written beside it by the endpoint from its own state, in a file version a version-1 reader skips, with the machine's cards address and the relayed projects; under SSH the choice takes the sheet only where a cards registration reaches the session, unless the session already has a sheet to drain; the choice reads sminos's own facts in its own process and asks nothing of `mawsd` or of sminos's daemon; what cannot be read is today's tool; the choice is made once per process (X6).
- The parent's X5 and X2: no second reader of a record and no second path to the door. Nothing here reads a record or appends a line.
- The parent's X1, X3, X4, X7: a change to the set after its publication is a ruling of the composite's writer and raises `version`. The rulings this child executes are section 7's; §S2 is their exact effect, and nothing else in the set moves.
- Nothing in use changes. Each milestone's "Proves" says which existing suites show it.

**The repositories' rules.**

- **Both repositories are public.** No file, test, fixture, document or commit message carries a path under a person's home, a machine's name, an account, a hostname or an installed software version. Fixtures use invented paths (`/Users/me/…`), the invented host `desk.example` and invented ids.
- MAWS (`CLAUDE.md`): gates are `scripts/ci-gate.sh <worktree> --gates static,unit,probes` (class 1a); an e2e group is `--gates e2e:<group>`; a call naming no gates is refused. While the Linux runner pool is down, every call takes `--class1a linux`. Electron groups (`e2e:remote`, `e2e:lane-a`, `e2e:daemon-idle-enrolled`) run on a Mac lane through the same script. The pinned set under `test/fixtures/sheet/set/` is never edited: it is copied again whole by `PROVENANCE.md`'s procedure.
- doperpowers (`sminos/CLAUDE.md`): every file of `sminos/types/sheet/` is written by `sminos/tests/sheet-contract.gen.py` and checked byte for byte (`--check`, `sminos/tests/test_sheet_contract.py`); the plugin's version rises with any shipped change (`scripts/bump-version.sh --plugin sminos`; the `version-bump` gate); an id, name or file name read from a file is checked whole (`fullmatch`). Work in a worktree under the repository's `.claude/worktrees/`, branch `question-sheet-c6-4`, from `origin/main`.
- **The live run is on the second Mac**, from the working directory and under the host alias the dispatch brief names (neither is written here), with scratch homes under `/tmp`, no credentials copied between machines, a real model only through the gateway that Mac runs on loopback, the model Haiku, and a spending cap the rig enforces (R15).

**Files shared with work in flight.** In doperpowers the Task Board's M7 and other sminos work move `sminos/.claude-plugin/plugin.json`'s version and may add to `sminos/skills/sminos/scripts/sminos.py`; no open pull request touches `sheet*.tsx`, `sminos_sheet*.py` or `types/sheet/`. Whichever lands second merges `main` and takes the next version. In MAWS nothing in flight touches `src/endpoint/`, `src/mawsd/` or the pin.

**Facts of the code at the pins.**

- **The page registration** (`src/mawsd/sheet-page/registration.ts`, `serve.ts`'s `sheetBeat`): `{v: 1, name, pid, url, reach: 'local', heartbeatAt}`, name `mawsd` or `mawsd-<12 hex>` (`registrationName`), written by replace through `confined-file.ts` every 10 s while the page listens, removed at a clean stop while it still names the pid. It lives inside the page's server, so where the page is not served nothing is written.
- **The endpoint** runs in `mawsd`'s process (`LazyEndpoint`, `src/mawsd/endpoint-seam.ts`); what the daemon gives it beside its services is `EndpointExtras` (`sheetBindings`, `sheets`). It holds everything the cards registration says: the web origin (`#webOrigin()`, the enrolment's `hub`, https or http on a loopback host, `apps/org-protocol/src/enrollment.ts`), the machine's ref (`services.machine.ref`, `^[A-Za-z0-9_-]{16,64}$`, `src/shared/machine/ref.ts`), whether an `h2` it signs now would list `rl2.sheet-cards` (`#identity()`'s capabilities; `sheetCardsOffered()` is false only under `MAWS_E2E` with the name withheld), whether its hub link is up (`links.hub.connected`: true at the hub's welcome, false when the link ends, at a key change and at unenrolment), and the projects it relays (`HubLink.relays(project)` over `HubLink`'s open projects, the question `Listings.qualifies` asks). A link that goes silent ends after two unanswered heartbeats of 15 s (`HubLink.#beat`).
- **Relayed projects** are the projects sminos opened on its log plane with a `hello` on its RL10 connection (`LogRelay.hello` → `HubLink.openProject`, `src/endpoint/rl10/log-relay.ts`); they are kept across hub reconnects and dropped when sminos's RL10 connection ends. Their ids are sminos's: its uplink says `hello` for every key of `hub_projects` (`sminos/skills/sminos/scripts/sminos_uplink.py`), which is `Project.id`.
- **The sminos home outside the spine** is `sminosHome(env, shell)` (`src/services/lane-a/discovery.ts`), resolved in `src/mawsd/daemon.ts` for the sheet watch; it throws under a test runner for a home under the real `~/.claude`, so a suite's daemon writes nothing into a person's home.
- **The Python reader** `surfaces()` (`sminos_sheet.py`) takes a file only if `v == 1` and copies six fields; `suiting(regs, remote)` takes the first alive one with `reach == "remote" or not remote`; `probe(session, remote)` and every step (`_step_locked`) call them. **The TypeScript reader** `surfaceOf(files, now, remote)` (`sminos/hooks/mods/sheet-model.tsx`) is the same rule by age alone, used for the line between steps (`readSurfaces`, `sheet.tsx`). Both skip a file of another `v` without counting it alive, ignore a field they do not know, and read every `*.json` of the directory. The line is `bandLine`: `<url>/s/<session>` when a surface suits, else `the page is unreachable: sminos sheet show <first 8>`.
- **The choice** is `chooseStart` (`sheet-model.tsx`), called at a process's first `session.start` (`sheet.tsx`); it runs `sminos sheet probe --session <id> [--remote]` and takes the sheet when `probe.surface` is not null. A record with open questions, owed outcomes or queued lines takes the sheet before the setting is read. Its reason is a debug line, `sheet: <choice>[ (<runner>)]: <why>`.
- **A session's project** is `sminos.session_project(session, launch_cwd)` (`sminos.py`): a `sminos join` override, else the launch directory's project. **Its access** is its record's (`session-records/<sid>.json`, `sminos_audience.policy_of`, default `listed`). A session's record may not exist yet at the choice: the engine does not order the classic SessionStart hook, which establishes it (`ensure_record`, `claim_launch`), before the plugin's `session.start` (the parent's §7).
- **The set** is at version 1, digest `594200ae…e277`; MAWS's copy is from doperpowers `2594002af` (`test/fixtures/sheet/PROVENANCE.md`); `src/shared/sheet/pin.test.ts` recomputes the digest and checks the version cell. `test/support/surface-schema.ts` reads `schema/surface.schema.json` from the pin and refuses a schema that uses a keyword it does not know.
- **The live rig of C6.3** (`test/live/sheet-phone.live.test.ts`, its support in `apps/sheet-page/e2e/live.ts`, `e2e/support/sheet-live.ts`, `test/live/support/`): one scratch root under `/tmp`, a scratch `mawsd` with the page on, enrolled to desk-hub in Miniflare in the rig's process, which serves built desk-web; a fake sminos on the daemon's RL10 socket that states members and says the log-plane hellos; Chromium with a virtual passkey paired as a `web-cards` device; terminal sessions in a private tmux, each pane started from an env file alone (`env -i`), each engine with a `--debug-file`. Nothing in MAWS opens SSH.

## Decisions settled at authoring

**The file and the set.**

- **R1 · The cards registration is a file of version 2 with its own schema file, and names its projects in a list.** Its exact shape is §S1. It is published as a second schema, `schema/surface.v2.schema.json`, beside `schema/surface.schema.json`, which stays byte for byte as it is, with `examples/surface.v2.json` beside `examples/surface.json`. One file holding both versions under `oneOf` was weighed and lost: the version-1 schema is also what MAWS's page registration and the Task Board's registration are held to (`test/support/surface-schema.ts`, `registration.test.ts`'s mirror), and a file that stays identical moves none of them. `v: 2` is what makes both of sminos's version-1 readers pass it over. A new field on a version-1 file would be ignored and the file taken for any session under SSH, and a new file name alone is read by both (the composite, section 7).
- **R2 · The machine is named by the `url`, and by no field.** The `url` is `<origin>/cards/<machine ref>`; a reader appends `/s/<session>` to it as to every registration's and never parses it. A `machine` field that a reader matches against the ref sminos kept from its endpoint's welcome (`daemon/identity.json`) was weighed twice, at authoring and at the buildability review, and lost. One sminos home has one sminos daemon, whose uplink is connected to one endpoint (the one `rl10.json` names), and a registration's projects are that connection's hellos; so two registrations in one home name the same project only where a second endpoint is fed the same ids by a stand-in for sminos, which is a rig, in a home of its own. Against that, the match would make every start under SSH depend on a second file of sminos's daemon, and a second statement of the machine could disagree with the `url`.
- **R3 · A project is named by the id sminos gives it (`Project.id`), exactly as the endpoint relays it.** The endpoint writes the ids its hub link holds open, which are the ids sminos's uplink said `hello` for, and sminos matches the id `session_project` gives the session. No name, path or remote is compared. The list is every relayed id: a channel's log is among them and matches no session's project, which is harmless. Listing sessions was weighed and lost in the composite.
- **R4 · The set's version becomes 2, and takes three things.** The composite's rule is to take each held item that changes nothing a reader of a live record does, checked against both repositories' readers. The check, per item:

  | held item | what reads it | result |
  |---|---|---|
  | the steer form (X3): `examples/terminal/steer.txt`, the words "and steer form" in two rows of the README and in the delivery schema's title | nothing composes it. In sminos the generator writes it and two tests read the file: the contract's `test_the_steer_carries_the_same_block`, and the mods' `sminos/tests/mods/test-sheet-step.sh`, which uses it as the vector for `deliveriesHeld` (`sheet-model.tsx`), the reader that draws receipts from any user row whose text begins as an envelope and settles nothing by it. That reader reads a block wherever it stands and does not need the form published. In MAWS, `src/shared/sheet/delivery.test.ts` names the file; `delivery.ts` likewise reads a block wherever it stands | **taken**: removed from the set; the mods' test keeps the same bytes as a vector of its own beside it, and `deliveriesHeld` is not changed |
  | the inbox's `delivered` line (X3) | the door admits it from any caller of `sminos sheet put` (`KINDS`, `sminos_sheet.py`); the step applies it and lets a retraction that names one be `too-late` (`sminos_sheet_step.py`, the parent's §4.2 rows 6 and 7, binding); the verdict it leaves is kept for the record's life; MAWS's reader takes the line and that verdict (`lineError`, `src/shared/sheet/read.ts`; `appliedDelivered`, `model.ts`); the fixtures `delivered-mixed` and `retract-too-late` stage through it and `src/shared/sheet/view.test.ts` walks both by name | **held again**: readers depend on it |
  | the surrogate clause (X7): `entry <n>, a string holds a lone UTF-16 surrogate` | nothing lists the clauses: MAWS's `call.ts` keeps the `Not done: ` line whole | **taken**: one line in `grammar/result.md` |
  | `.incarnation` (X7) | MAWS's reader opens named files and never lists a record's directory; sminos reads it only in `record_identity` | **taken**: one paragraph in the README, no fixture file |
  | `show`'s header on a `hidden` entry (X7) | it changes what every reader of `show --json` receives | **held again** (the composite's ruling) |

  The `delivered` line is not a publication detail. Removing it from the set alone would leave the door admitting a line the set calls malformed, which MAWS's reader would drop while sminos's step applied it; removing it from the door and the step changes what the step does with an inbox that holds one and strikes two rows of a binding table. That is a change to the parent's §4 and X2, for its writer to rule on its own (last section).
- **R5 · Nothing else in the set moves**, and the generator proves it: after M1 the only paths whose hash differs from version 1's manifest are `README.md`, `grammar/result.md` and `schema/delivery.schema.json` (its title); `examples/terminal/steer.txt` is gone; `schema/surface.v2.schema.json` and `examples/surface.v2.json` are new.

**The writer, in MAWS.**

- **R6 · The endpoint decides, the daemon writes.** The endpoint owns when the file is alive and what it says, because every condition but one is its own state; the daemon owns the file (the sminos home, the name, the confinement), because `src/endpoint/` imports nothing of `src/mawsd/` but types and the home's resolution is the daemon's. The seam is one member of `EndpointExtras`, `sheetReach` (§S4), in the pattern of `sheets`. A seam member through which the page's server would ask the endpoint was weighed and lost: the composite rules the file must not depend on the page being served, and a poll cannot remove the file at the moment the link ends.

  The file is alive exactly while all of these hold. The endpoint's, read together in one step: it is started and not stopped; its enrolment is `org-listed`; an `h2` it would sign now lists `rl2.sheet-cards` (`#identity()` is not null and its capabilities hold the name); `links.hub.connected` is true; and `#webOrigin()` is not null. And the daemon's: no yield to an older app is in progress or in force: from the moment a yield names a pid (`onYield`, `src/mawsd/spine-seam.ts`), since the spine refuses new commands from then while its state may stay `releasing` for up to the yield's 60 s deadline, until the yield lifts and the state is not `yielded` (`SpineState`). (Written first as the state `yielded` alone; the whole-branch review found the `releasing` window, 2026-12-02.) While the spine is yielded to an older app the endpoint answers every sheet `unavailable` (the composite's section 2), for as long as that app runs, so the phone would open a page that says this Mac cannot show its sheets; a spine that is merely cold loads at the phone's first request and is no reason to withdraw. `refused` (another process holds `spine.lock`) is left out on purpose: the seam leaves that state only at a later trigger, with no event when the holder goes, so a file withdrawn on it could stay withdrawn on a quiet machine after the reason was gone. What that costs, a phone page that cannot show the sheet while such a process runs, is in the tracker. The endpoint judges every 10 s (`SHEET_REACH_BEAT_MS`, X4's liveness rule) on a timer that holds nothing awake, and at once at the moments its conditions and its list move in ordinary running: the hub's welcome, the link's end, a key change, a change of its standing (`#stand`, which takes `org-listed` away without ending the link), unenrolment, `stop()`, a project opened on the log plane, and the end of sminos's RL10 connection, which closes them all (`LogRelay.closeAll`). The daemon's sink applies the spine's state at each change of it. A moment not among these (an enrolment replaced, in the instants before its new key is in force) is bounded by the beat at 10 s, inside the composite's 30. Judged true, the file is written with a fresh `heartbeatAt`; judged false, it is removed if it still names this process.

  A hub on a loopback host is carried like any other. It is the development hub (`checkHub` admits http only there), its web app is opened on the same Mac, and the registration says what the endpoint carries, as the cards themselves do; leaving it out was weighed at the buildability review and would also leave the live run's hub out.

  The bounds that follow, which M2's tests pin and the tracker records: the file is gone in the step in which the endpoint learns it lost its link or its enrolment; where the removal cannot be made (the home's permissions changed) nothing more is written, so it is not alive 30 s after its last heartbeat; a link that went silent is known lost after 30 to 45 s, so the file can describe a link that is gone for that long; and the `projects` list is rewritten in the step in which a project is opened or sminos's connection ends, the beat being only what repairs a write that failed. A session started under SSH inside the one lag that remains takes a sheet the phone reaches once the link is back, and its terminal's `sminos sheet` answers meanwhile (the composite's section 7).
- **R7 · The file's name is the page registration's with `-cards`**: `mawsd-cards` for the default profile's daemon and `mawsd-<12 hex>-cards` for any other (`registrationName` and the suffix), so a scratch daemon sharing a home never writes the default one's file, and neither collides with a page registration (`cards` is no 12-hex string). A registration of a scratch daemon reaches no real session: its projects are the hellos of whatever sminos is connected to it.
- **R8 · The list is cut to what the schema holds.** Ids that do not match the schema's pattern are left out (they could match no sminos project), the rest are sorted by code unit, and at most 256 are written; the cut, should it ever happen, is one log line per change of the count. A session in a project cut from the list has today's tool, the safe side; a channel's log counts toward the 256 like any other. The bound is the schema's, which a published file needs, and is far past what a machine relays; it is in the tracker.

**The readers and the choice, in sminos.**

- **R9 · One suiting rule, in both readers** (§S3 states it exactly). A version-2 registration suits a session only where it reaches it, under SSH or not. A version-1 registration suits only a session not under SSH, whatever its `reach` says: a version-1 file with `reach: remote` names no project, so under SSH it reaches nobody. No production writer ever wrote one; sminos's stand-in (`sminos/tests/sheet_surface.py`) and its live check move to version 2. A session not under SSH takes a `local` registration before a `remote` one, so a session at the Mac keeps the local page while both are alive; the order by name alone would not hold that (`mawsd-cards` sorts before a scratch daemon's `mawsd-cb…`).

  One consequence is new and is the parent's §7 applied as written ("under `SSH_CONNECTION` a `remote` surface is required", and nothing more of a session elsewhere): a session at the Mac itself, with the setting on and no local surface alive (the page turned off, or its port taken), takes the sheet where a cards registration reaches it, and its line links to the phone's web app. Keeping today's dialog there instead was weighed; it would need a rule the parent does not have and leave C7's default depending on the page alone.
- **R10 · The facts are read by one function, lazily, and never guessed.** `reach_facts(session, cwd)` (§S3) is called at most once per probe and per step, and only when an alive version-2 registration is the next candidate, so a machine with no cards registration, and a session at the Mac with the page alive, pay nothing. It establishes nothing: no record, no binding, no claim, no join, no event in a log. (What sminos's resolvers write for any caller they write here too: `launch_cwd`'s cache of a transcript's launch directory, and a warning said once with its line in `daemon.log`.) Its project is `session_project`'s over the session's launch directory, which the probe is now passed (`--cwd`) and the step's event carries (`cwd`), each used only until the transcript names one (`launch_cwd`'s `fallback`). A spawned session's launch id reaches it the same way (`--launch`, `launch`), from the engine's environment as the mod reads it, so nothing rests on what a command the mod runs inherits. Its privacy is the record's; for a session with no record yet it is the access `ensure_record` would write at that moment, by that function's own candidate rule and not a copy of it (a pending launch's, else its lineage's, else private where a stream of its own is catalogued, else the default). Anything that throws, a record file that cannot be read, a launch directory that tells nothing: the facts are unknown and no version-2 registration suits. Unknown is told from absent at the reads `reach_facts` makes of its own: where sminos's helper gives one answer for both (`sminos_records.bound_to` for a binding that is absent or unreadable, `sminos_audience.streams_of` for a catalogue that is absent or unreadable), `reach_facts` looks at the file itself, and one that is there and cannot be read is unknown. The reads inside sminos's shared rules are left as they are (a predecessor's record that cannot be read ends the lineage, and a join override that cannot be read is no override): there the facts are what sminos itself will record and join the session as, which is what the endpoint then lists, so the choice and the phone's card agree; a stricter read in those resolvers, raised at the re-check, would make the choice disagree with the record sminos goes on to write. The read is bounded on its own, at 5 s (`REACH_FACTS_S`, by the alarm `run_record` already uses for a hook's verb), after which the facts are unknown and the probe or the step goes on: a lineage read can walk a project's log, and the probe's caller kills the whole command at its limit, which would lose the answer the drain rule needs.

  Calling `ensure_record` from the probe and reading the record back was weighed and lost: it would write a record, and publish a join, from a process that has not decided whether the session is a member. Asking the session's bridge or sminos's daemon is ruled out by the composite.
- **R11 · The line's reader is given the facts and judges by them.** The probe's output and a step's view carry the facts when they were read (§S3); the mod keeps the latest it was given in the process's memory (not in `$.state`: a reload reads them again at its first step) and hands them to `surfaceOf`, which applies R9's rule with them. So between steps the line stops linking a cards registration as soon as that registration stops naming the project the mod last heard (sminos's uplink dropped, the project left), or is no longer alive; a session that turned private or joined elsewhere is noticed at its next step, when the facts are read again. Until then the link opens the page that says the session is not on the person's cards and names `sminos sheet` (C6.3's V24). A cards registration that becomes alive when no facts were ever read is linked from the next step on. Both lags are accepted: the line is drawing, and the choice does not depend on it.
- **R12 · The choice's reasons are exact strings**, since the live run and a person reading a debug log tell the cases apart by them (§S3 lists them).

**The order, and what each mix of versions does.**

- **R13 · sminos lands first, because MAWS pins the set from a merge commit.** M1's pull request publishes the set at version 2 and both readers; MAWS then copies the set from that merge commit and writes the file. Neither order is unsafe, and §S5 is the table. M1 may merge before the live run: until MAWS writes a version-2 file nothing differs for any session but one under SSH beside a version-1 `remote` registration, which no product writes. If the live run finds a defect in sminos, a second pull request there fixes it and M3 runs again on its merge commit; a defect in the published schema itself would need the composite's writer and version 3, which is why §S1 is fixed here and both repositories test against the one published example.

**The live run.**

- **R14 · The hop is the rig's own `sshd`, on loopback, with keys made in the scratch.** The rig starts the system's `sshd` binary as the run's user on a loopback port, with a host key, a client key and an `authorized_keys` it generates under the scratch root, and starts each session "under SSH" as a tmux pane whose command is the `ssh` client with a forced terminal (`-tt`) to that port. It is a real SSH connection with a terminal: the engine's `SSH_CONNECTION` is the value that `sshd` set for the login, carried by name into the session's otherwise clean environment, and its standard input is the connection's terminal. Logging in to the Mac's own account through its system `sshd` was weighed and lost: it needs a key authorized for that account, which is a change to the owner's `~/.ssh` or an agent forwarded from another machine, and it runs the account's login files. Setting the variable by hand is what sminos's own live check does and is not a hop. If the rig's `sshd` cannot give a terminal on that Mac (step 0 says so before any model call), the fallback is the system `sshd` with an agent forwarded by whoever starts the rig (`ssh -A`), and where that cannot be had either the run is blocked on the owner and says so.
- **R15 · The cap is US$0.25 for all of this child's live runs together**, held by the rig's guard as in C6.3 (`SHEET_LIVE_BUDGET`, stopping at 85%); the model is Haiku through the gateway on the second Mac's loopback. The run makes about five short turns (C6.3's eleven steps cost US$0.03 in all), so the cap leaves room for the reruns a new rig needs and stops a runaway an order of magnitude earlier than C6.3's did. The dispatcher may set another figure in the brief.
- **R16 · The rig's sminos uplink is the fake**, as in C6.1 and C6.3: the relayed projects are the fake's hellos, to which the rig gives the scratch project's id as the real `sminos` names it. So the live run proves the file, the hop, the choice, the line and the answer end to end, and that the id sminos gives a session's project is the id sminos's uplink hellos is proven by M1's test (K12), not live. A real uplink against a hub in process was weighed and left to recomposition on the owner's Macs, where it is real.

## Interfaces and Dependencies

### §S1 · The cards registration (M1 publishes; M2 writes; M1's readers read)

    <sminos home>/sheet/surfaces/<name>.json
    { "v": 2, "name": "mawsd-cards", "pid": 4321, "url": "https://desk.example/cards/mref-0000000000000001",
      "reach": "remote", "heartbeatAt": "2026-12-01T10:00:00.000Z",
      "projects": ["5eed0000-0000-4000-8000-0000000000a1", "5eed0000-0000-4000-8000-0000000000a2"] }

Every field is required and no other is allowed.

| field | rule |
|---|---|
| `v` | the integer 2 |
| `name` | `^[A-Za-z0-9._-]{1,64}$`; the file is `<name>.json` |
| `pid` | an integer from 1: the writing process, which a reader with the full rule checks is running |
| `url` | 1 to 2000 characters, `^https?://[^\s?#]+$`: an address with no query, no fragment and no white space, which may carry a path. A reader appends `/s/<session>`, after taking one trailing slash off should a writer leave one. It is not parsed |
| `reach` | the string `remote` |
| `heartbeatAt` | `^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$`; alive while at most 30 s old (X4) |
| `projects` | a list of at most 256 strings, each `^[A-Za-z0-9._-]{1,64}$`: the ids of the projects this surface reaches. It may be empty: the surface is alive and reaches nobody |

`schema/surface.v2.schema.json` states exactly that, in the set's keywords (`type`, `properties`, `required`, `additionalProperties: false`, `const`, `pattern`, `minimum`, `minLength`, `maxLength`, `items`, `maxItems`), with the title `A surface's registration, version 2: a surface away from the machine, with the projects it reaches (composite §7; C6's section 7).` `examples/surface.v2.json` is the object above in the set's serialization. A version-1 file is held to `schema/surface.schema.json`, unchanged; a file's `v` says which schema holds it.

### §S2 · The set at version 2 (M1)

`MANIFEST.json`'s `version` is 2. Against version 1:

- **New:** `schema/surface.v2.schema.json`, `examples/surface.v2.json` (§S1).
- **Removed:** `examples/terminal/steer.txt`.
- **`schema/delivery.schema.json`:** its title becomes `The <sheet-delivery> block (plan I7): the last line of an envelope.` Nothing else in it moves.
- **`grammar/result.md`:** the list of clauses gains, after `entry <n>, lines must be [a, b] with 1 <= a <= b`, the line `entry <n>, a string holds a lone UTF-16 surrogate`.
- **`README.md`:** the row for `schema/delivery.schema.json` reads "the `<sheet-delivery>` block (I7)"; the row for `examples/<name>/` loses "`terminal/` also has `steer.txt`; "; the row for `schema/surface.schema.json` reads "a surface's registration, version 1 (composite §7)"; two rows are added, `schema/surface.v2.schema.json` ("a surface's registration, version 2: the cards registration of a machine whose endpoint carries sheets to the phone") and `examples/surface.v2.json` ("a version-2 registration"); and "Readings fixed with the set" gains two entries:
  - "**A registration's version.** A file's `v` says which schema holds it. A reader takes a version it knows and passes over any other without counting it alive. A version-1 registration suits a session that is not under `SSH_CONNECTION`. A version-2 registration suits a session, under `SSH_CONNECTION` or not, only where it reaches it: the session is not private and its project's id is one of `projects`. A session not under `SSH_CONNECTION` takes a `local` registration before a `remote` one."
  - "**A record's own file.** A record's directory may hold `.incarnation`, the writer's own: 32 hex digits and a newline, minted once, by which a removal or a late projection tells a record from one made at the same path since. No fixture or example holds it. A reader does not read it, and ignores any name in a record's directory that it does not know."
- **Unchanged, byte for byte:** every other file, `schema/surface.schema.json`, `examples/surface.json`, `schema/inbox-line.schema.json`, `schema/state.schema.json`, `schema/show.schema.json` and every fixture among them (R4, R5).

### §S3 · sminos's readers, the facts and the choice (M1)

**Reading** (`surfaces()` and `surfaceOf`): a file is taken when it holds its version's schema, checked whole as today for version 1 and by §S1's rules for version 2 (a duplicate id in `projects` is not an error). A taken registration keeps its `v`, and its `projects` for version 2. Alive is unchanged: the heartbeat's age in both readers, and the running pid in the Python one. `sminos sheet surfaces --json` prints each registration with the fields of its version; the plain print is unchanged. `surfaces` in the probe and the view stays the count of alive registrations of every version.

**Suiting** (`suiting(regs, remote, facts)` and `surfaceOf(files, now, remote, facts)`): among the alive registrations, in the order `local` before `remote`, then `mawsd` before the others, then by name, then by file name, the first that suits:

| registration | suits when |
|---|---|
| version 1 | the session is not under `SSH_CONNECTION` |
| version 2 | the facts are known, `private` is false, and `project` is one of its `projects` |

`facts` is given to the Python `suiting` as a function it calls at most once, and only when it reaches a version-2 registration; to `surfaceOf` as the latest value the mod holds (R11), where undefined and null both mean unknown.

**The facts:** in `sminos/skills/sminos/scripts/sminos_sheet.py`,

    reach_facts(session, cwd="", launch="") -> {"project": "<id>" | None, "private": bool} | None

`None` is "could not be read"; `project: None` is a session in no project. The rule and its own time bound are R10.

**The probe:** `sminos sheet probe --session <id> [--remote] [--cwd <dir>] [--launch <launch id>]`. It reads the record first, and for a record that holds open questions, owed outcomes or queued lines it does not read the facts at all (a version-2 registration then does not suit and `facts` is absent): the choice takes such a session's sheet whatever the surfaces say, and nothing optional may stand between it and that answer. Its output gains `remotes`, the number of alive version-2 registrations, and, only when the facts were read, `facts` (the object, or `null`). `surface` is as today: the registration that suits, as `{name, url, reach}`, or `null`.

**The step:** an event may carry `cwd`, a string of at most 4096 characters, and `launch`, a launch id (`sminos_records.LAUNCH_RE`); `_event_error` refuses anything else. The mod sets `cwd` on every event from `$.session.cwd()`, and `launch`, on the probe and on every event, when the engine's environment holds one (`$.env.get` of `sminos_records.LAUNCH_ENV`'s name). The view gains `facts` when they were read in that step. A fixture's event carries none, and no fixture changes.

**The choice** (`chooseStart`): the rows of its table are unchanged, and the row for a setting that is on reads the probe as today (`probe.surface` not null is the sheet). The mod passes the session's directory to the probe. One thing in the row above it changes: the drain rule is applied to whichever probe the choice holds, the one made after the setting was read included (today it is applied only to the first, so a first probe that failed and a second that answered would read a record with work by its surface alone, which under SSH the probe now leaves null for such a record). The reasons for today's tool in the setting's row become:

| condition, in this order | `why` |
|---|---|
| the probe gave nothing | `the surfaces could not be read` |
| under SSH, `remotes` is 0 | `no remote surface is alive` |
| `facts` is `null` | `this session's project or privacy could not be read` |
| `facts.private` | `this session is private` |
| `remotes` is above 0 | `no alive remote surface names this session's project` |
| otherwise | `no surface is alive` |

and the reason for the sheet stays `the surface <name> is alive and suits`.

**The line** (`bandLine`) is unchanged: with a cards registration it reads `<n> open question(s) · <origin>/cards/<machine ref>/s/<session>`.

**As M1 built it** (doperpowers branch `question-sheet-c6-4`), what M3's rig reads:

- `sminos sheet surfaces --json` prints `{"surfaces": [...]}`, each entry the fields of its version plus `alive`, its `url` with one trailing slash taken off; the plain print is unchanged (`<name>  <url>  <reach>  alive|stale`).
- `sminos sheet probe` prints `{record, open, pending, queued, surface, surfaces, remotes[, facts]}`; `facts` is absent where they were not read (no alive version-2 registration reached, a local one suited first, or the record holds work) and `null` where read and unknown. A `--launch` that is not 32 hex digits exits 1.
- The choice's debug lines are `sheet: <choice>[ (terminal)]: <why>` with §S3's reasons verbatim; a version-1 `remote` registration alone under SSH gives `no remote surface is alive`.
- The mod reads the session's directory and the launch id once per `session.start` (`$.env.get('SMINOS_LAUNCH')`: the engine's loader takes only a literal name) and sends both on the probe and on every step event.
- The privacy rule for a session with no record is `sminos.record_candidate`, the candidate rule taken out of `ensure_record`, which calls it. Beyond R10's list the facts are also unknown for derive's own fork, a pending launch file that is not a whole provenance, and a `streams.json` that is not an object.
- The Task Board's `board_of` had called the sheet's `suiting`; it keeps the old version-1 rule as its own (the board's registration has no second version), so the board's link and the sheet's choice no longer share a suiting function.

### §S4 · The writer (M2)

In `src/mawsd/sheet-reach.ts` (new, on the daemon's run path: Node builtins, `./sheet-page/confined-file` and `registrationName`):

    export interface RemoteRegistration { v: 2; name: string; pid: number; url: string; reach: 'remote'; heartbeatAt: string; projects: string[] }
    export const remoteRegistrationName: (defaultProfile: boolean, profileDir: string) => string;   // R7
    export function sheetReachSink(deps: { home(): Promise<string | null>; name: string; pid: number; now(): number; log(line: string): void }): SheetReachSink & { spineState(state: SpineState): void };

and, exported from the endpoint's index beside `SheetWaitingSource`,

    export interface SheetReachSink { set(reach: { url: string; projects: readonly string[] } | null): void }

`spineState` is the daemon's alone (the return type is the intersection, as `sheetWaitingSeam`'s is), called where `daemon.ts` already tells `sheetWaiting` each state.

`set` with a value writes the file by replace with a fresh `heartbeatAt` (the confinement and the modes of the page registration's: directories 0700, the file 0600, nothing made where the home does not exist); `set(null)` removes it while it is a regular file that still names this pid, bounded at 64 KiB (a full list is about 10). The last call wins, also against a home still being resolved. From the moment a yield names a pid until it lifts and the state is not `yielded`, a held value is treated as null, and it is written again then (R6; the seam's `onYield(yielding)` tells the sink both edges, whatever the release's state). An outcome is logged when it changes, in the words `sheetBeat` uses. `EndpointExtras` and `EndpointOptions` gain `sheetReach?: SheetReachSink`; `src/mawsd/daemon.ts` builds it with the home's resolution it already has for the sheet watch (one resolution, shared) and `remoteRegistrationName` over the profile, and passes it in the extras. An endpoint given none writes nothing, which is every suite's endpoint but those that ask for it.

In `src/endpoint/sheet-reach.ts` (new), a small owner of the beat that the `Endpoint` constructs when it has a sink and `sheetCardsOffered()`: it is given a function that answers R6's condition as `{ url, projects } | null`, calls the sink with it on the timer and when the `Endpoint` tells it to judge (the moments R6 lists; the two of the log plane reach it through the hook `relayed` already gives for an opened project and one beside it for the connection's end), and stops with a last `set(null)`. `HubLink` gains `relayedProjects(): string[]`, the keys of the map `relays` reads, so the list and the listing rule cannot disagree.

**As M2 built it**, what M3's rig reads:

- The beat owner is given `{origin, ref, relayed}`; `cardsUrl` and R8's cut (`reachProjects`) are pure functions in `src/endpoint/sheet-reach.ts`, and a url §S1 refuses is never written. `EndpointOptions.sheetReachBeatMs` is a suites' seam (the moment tests run with an hour's beat).
- The moments, each judged synchronously in that step: the hub link's `welcome` and `ended` hooks (the second covers a cut socket, a dead link, a hub's verdict and `hub.stop()` in a key change or unenrolment), `keyChanged`, the end of every `#stand`, `#unenroll` (right after the state is unenrolled, before the link closes), `stop()` (first), RL10's `relayed`, and RL10's new `unrelayed?()` after both `relay.closeAll()` sites. A replaced RL10 connection briefly writes an empty list until its own hellos arrive.
- The sink resolves the home only once it has a value to write; a removal that throws is tried again at the next null. One memoised `sheetHome()` in `daemon.ts` serves the watch and the sink; its failure line is `[sheet] no sminos home for the sheet watch or the cards registration (<why>)`.
- The file is one line, `JSON.stringify` in §S1's field order and a newline, 0600 in 0700 directories; a scratch daemon's is `mawsd-<12 hex>-cards.json` beside its page's `mawsd-<12 hex>.json`.
- `mawsd`'s log lines to time against (each prefixed by an ISO time with milliseconds): `[endpoint] endpoint: connected to the hub (generation <n>)`; `[sheet reach] the cards registration: written as <name>, naming <n> project(s), at each judgment`, logged at the first write and whenever the outcome (the count included) changes; `[sheet reach] the cards registration: removed (<name>)`, which at the link's end precedes `[endpoint] endpoint: the hub connection <why>; connecting again in <n> ms` in the same step.
- The `docs` job ran only on a docs-only tree when M2 was gated; master's #949 (merged here at `193808f36`) runs it beside static on every run that selects static, so the landing's class 1a checks the tracker's cells.

### §S5 · What each mix of versions does (M1, M2, M3)

| plugin | MAWS | a session under SSH, setting on | a session at the Mac |
|---|---|---|---|
| before M1 | before M2 | today's tool (no `remote` registration exists) | as today |
| after M1 | before M2, or an endpoint not enrolled, not connected, or with `rl2.sheet-cards` withheld | today's tool: no version-2 file is alive (`no remote surface is alive`) | as today |
| before M1 | after M2 | today's tool: both version-1 readers pass the version-2 file over | as today; the version-2 file is not counted |
| after M1 | after M2 | the sheet where the cards registration reaches the session; else today's tool | the local page while it is alive; R9's consequence where it is not |

A session that already has open questions, owed outcomes or queued lines takes the sheet in every row.

## The acceptance, by clause

The child's acceptance in the composite, cut into the clauses a milestone proves.

| clause | what it says | proven in |
|---|---|---|
| K1 | with the endpoint enrolled, listing `rl2.sheet-cards` and connected, a second registration is alive beside `mawsd`'s: version 2, `reach: remote`, the url `<origin>/cards/<machine ref>`, the relayed projects | M2; M3 step 1 |
| K2 | it names a project as the endpoint begins relaying it, and no project while none is relayed | M2; M3 step 2 |
| K3 | it is removed in the step in which the endpoint learns it lost its enrolment, its standing or its hub link, at a clean stop, and while the spine is yielded to an older app; where it cannot be removed it is not alive 30 s later; it is never written with `rl2.sheet-cards` withheld, with no sink, or where the sminos home does not exist | M2; M3 step 9 (the link) |
| K4 | a version-1 reader passes it over: an older plugin on the same Mac, under SSH, has today's tool | M1 (the published example fails the version-1 schema); M3 step 3 (the older checkout's own probe and choice) |
| K5 | under SSH with the setting on, a session in a named project that is not private takes the sheet, and its line links to `<origin>/cards/<machine ref>/s/<session>` | M1; M3 step 4 |
| K6 | that question is answered from the phone's web app, opened at the printed address | M3 step 4 |
| K7 | under SSH, a session in a project that is not named, a private one, one whose facts cannot be read, and any session beside only a version-1 `remote` registration, have today's tool, each with its own reason | M1; M3 steps 5 and 6 (the first two) |
| K8 | such a session that already has a sheet to drain takes the sheet, and its line names `sminos sheet show` | M1; M3 step 7 |
| K9 | a session not under SSH takes the local registration while one is alive, with the cards registration alive beside it | M1; M3 step 8 |
| K10 | the line and a step's view follow the same rule: no link to a cards registration for a session the reader can tell it does not reach | M1 |
| K11 | the set is at version 2 with §S2's changes and no other; MAWS's pin names M1's merge commit, the sminos version it published, version 2 and the digest, and every MAWS suite that walks the set passes | M1; M2 |
| K12 | the id sminos gives a session's project is the id its uplink says `hello` for, and the endpoint writes the ids it relays, cut only as R8 says | M1 (sminos's test); M2 (the endpoint's) |
| K13 | nothing in use changes: with the setting off, and for each row of §S5 | M1; M2; M3 steps 3 and 9 |

## Plan of Work

M1 is in doperpowers and ends merged. M2 and M3 are in MAWS, on this branch, and end in one pull request.

### M1 — sminos: the set at version 2, both readers, the choice under SSH

**At its end.** doperpowers `main` holds the set at version 2 (§S2) and a sminos whose two readers take both versions of a registration under R9's rule; a session under SSH with the setting on takes the sheet exactly where an alive cards registration reaches it; `sminos sheet probe` says why not; the line links a cards registration only for a session it reaches. The merge commit, the sminos version it published and the set's digest are written in Progress.

**Touches.** `sminos/tests/sheet-contract.gen.py` and everything it writes under `sminos/types/sheet/`; `sminos/tests/test_sheet_contract.py`; `sminos/skills/sminos/scripts/sminos_sheet.py` (`surfaces`, `suiting`, `reach_facts`, `probe`, the step's event and its call of `suiting`, the `sheet` command's `probe` arguments and `surfaces` print), `sminos_sheet_step.py` (`view`'s new field), and `sminos.py` only for what R10 needs of `ensure_record`; `sminos/hooks/mods/sheet-model.tsx` (`surfaceOf`, the probe's and the view's types, `chooseStart`'s reasons) and `sheet.tsx` (the probe's `--cwd`, the event's `cwd`, the facts kept and handed to `surfaceOf`); `sminos/tests/sheet_surface.py` (the stand-in writes either version: `--v 2 --project <id>…`); `sminos/tests/mods/live-sheet-check.py` (its SSH case uses a version-2 stand-in that names the session's project; it is not run here); the suites beside them (`sminos/tests/test_sheet_step.py`, `sminos/tests/mods/sheet-model.test.ts`, `sheet.test.ts`, `test-sheet-step.sh`, which reads the steer from a vector of its own from now on, R4); and every statement this makes false in `sminos/hooks/mods/README.md` (the paragraph on the choice: "under `SSH_CONNECTION` only one of reach `remote` suits"), `sminos/hooks/hooks.json`'s description, `sminos/hooks/mods/CLAUDE.md`, `sminos/CLAUDE.md` and the skill's references, found by search. The plugin's version.

**Interfaces.** Exposes §S1 and §S2 (the set M2 pins) and §S3. Consumes nothing.

**Decisions.**

- R1 to R5, R9 to R13.
- The generator is edited first and the set regenerated from it; no file of the set is edited by hand. `MANIFEST.json`'s `version` is the generator's constant. R5 is a test: the paths whose hash differs from version 1's manifest are exactly the three it names, with one path gone and two new (the version-1 manifest's hashes are constants of the test, taken from `git show origin/main:sminos/types/sheet/MANIFEST.json` before the change).
- `reach_facts` shares `ensure_record`'s rule for a session with no record by a read-only extraction of how that function chooses the provenance it would establish, which `ensure_record` then calls itself; the extraction changes nothing `ensure_record` does, and the sminos suites that cover it stay as they are. Two things seen in the code: `session_evidence` binds a MAWS-launched session's app session as a side effect (`bind_launched`), so `reach_facts` does not call it for a marked session and reads such a session's facts as unknown until its record exists; and a spawned session's provenance waits in the pending launch file (`sminos_records.pending_path`) until one of its hooks claims it, so `reach_facts` reads its access there, for the launch id it is given, only while that launch is bound to this session or to none yet (`bound_to`: a `claude` started from a seat's shell inherits the variable and finds it bound to another), and never claims or binds it. A pending file that cannot be read as a provenance is unknown.
- The facts are read inside the step where the step reaches a version-2 registration, under the record's lock. That is accepted: it happens only under the lazy rule of R10, the lock's waiters allow 10 s, and reading the registrations before the lock would read them at a different moment than the step's clock.
- A value from a file is checked whole (`fullmatch`): the url's pattern and each project id.
- The mod's kept state in `$.state` keeps its shape; the facts live in the module's memory beside `sheet.remote`.
- Whichever of this pull request and other sminos work lands second merges `main` and takes the next plugin version.

**Does not touch.** The door, the step's apply table, the envelope, `show`'s output, the inbox line's and the state's schemas, any fixture (R4); today's tool (`ask.tsx`) and its yield; the choice's rows above the setting (the kept choice, MAWS's proof), and the drain rule but for the probe it reads (§S3); `MAWS_QUESTION_SHEET`; the setting's default; anything outside `sminos/` but the docs that describe it.

**Proves.** K4 (the published version-2 example is refused by `schema/surface.schema.json`, and the version-1 example by `schema/surface.v2.schema.json`), K5, K7, K8, K9, K10, K11 (its half), K12 (its half), K13 (its half). Behaviours its tests pin, beyond those:

- both readers take the published version-2 example and each malformed neighbour of it is passed over without being counted alive: `v` 3, a missing or extra field, `reach: local` with `v: 2`, a url with a query or white space or past 2000 characters, 257 projects, a project id with a `/`, a `projects` that is not a list;
- R9's table, case by case, in both readers with the same vectors: under SSH a version-1 `remote` registration does not suit; a version-2 one suits only with facts that are known, not private and name one of its projects; not under SSH a version-1 registration suits as before, and a `local` one is taken before a version-2 one whatever their names;
- the facts are not read when no version-2 registration is alive, nor when a `local` one suits first (a probe and a step with a `reach_facts` that fails the test if called);
- `reach_facts`: a session with a record reads that record's access; one with an unreadable record file is unknown; one with no record reads a pending launch's access, else its predecessor's, else private where its own stream is catalogued, else not private; a binding file or a stream catalogue that is there and cannot be read is unknown, and a pending launch bound to another session is not read; a `sminos join` override wins over the launch directory; a session in no project reads `project: None`; it establishes nothing (with a transcript and no launch cache: no file under the records' directory, no binding or pending launch, and no project's log differs before and after); a read that outlasts its bound is unknown, and the probe still answers;
- a probe of a record with an open question answers without calling `reach_facts`, beside an alive version-2 registration and under `--remote`;
- K12's half: for a session in a checkout of a hub project, the id `reach_facts` gives is a key of `sminos_uplink.hub_projects`;
- the choice: each row of §S3's reasons, and the drain rule ahead of all of them (a record with an open question takes the sheet under SSH with no registration at all, also when the first probe gave nothing and the second answered);
- the line: with facts held and a cards registration whose `projects` stops naming the project, `surfaceOf` gives none and the line names `sminos sheet show`; a view with new facts replaces the old;
- a step's call result still ends with the no-surface sentence exactly when no registration suits.

**Gate.** doperpowers' gates on the pull request's head: `shell-lint`, `version-bump`, `sminos`, `sminos-suites-a`, `sminos-suites-b`, `sminos-suites-c`, `sminos-mods`, and whichever others its paths select. Then the branch review (medium), then the merge.

### M2 — MAWS: the pin at version 2, and the endpoint's second registration

**At its end.** MAWS's pin is the set at version 2 from M1's merge commit, and every suite that walks it passes. A `mawsd` whose endpoint is enrolled, connected and lists `rl2.sheet-cards` keeps `<sminos home>/sheet/surfaces/<name>-cards.json` alive, naming its cards address and the projects it relays, whether or not the local page is served, and takes it away when it stops being true (R6).

**Touches.** `test/fixtures/sheet/set/` (copied again whole by `PROVENANCE.md`'s procedure) and `test/fixtures/sheet/PROVENANCE.md` (the row moved to M1's merge commit and pull request, the sminos version, version 2, the digest); `src/shared/sheet/delivery.test.ts` (its two lines about `steer.txt`) and the head comment of `delivery.ts` that names the steer; `test/support/surface-schema.ts` (it takes the schema's file name and learns `items`, `maxItems` and `maxLength`, still refusing a keyword it does not know). New: `src/mawsd/sheet-reach.ts` and `src/endpoint/sheet-reach.ts` with their suites. Changed: `src/mawsd/endpoint-seam.ts` (`EndpointExtras`), `src/mawsd/daemon.ts` (the sink built and passed; the home's resolution shared with the sheet watch), `src/endpoint/endpoint.ts` (the option, the owner of the beat, R6's condition and its moments), `src/endpoint/rl10/` (the hook for the connection's end, beside `relayed`), `src/endpoint/hub-link.ts` (`relayedProjects`), `src/endpoint/index.ts` (the type's export), the endpoint's test world where a case needs a sink (`test/endpoint/sheet-world.ts`), and `docs/tech-debt-tracker.md` (R6's lag and its `refused` case; R8's bound; R9's consequence; R16's limit).

**Interfaces.** Consumes §S1 and §S2 as M1 published them. Exposes §S4 and the file, which M3 reads.

**Decisions.**

- R6, R7, R8.
- The pin is copied from the merge commit itself (`git archive`), never from a checkout's files, and no file of the copy is edited. If a suite that walks the set fails for a reason §S2 does not name, that is a finding against M1, not a test to adjust.
- The endpoint's suites prove the conditions against the hub in Miniflare in process with the fake sminos they already have (`test/endpoint/miniflare-hub.ts`, `sheet-world.ts`), and the sink against a temporary home; the file's bytes are held to the pin's `schema/surface.v2.schema.json` through `test/support/surface-schema.ts`, and the pin's own example is held to it too, as `registration.test.ts` does for version 1.
- The timer is unreferenced and asks nothing of the spine or of any host: a beat is a read of the endpoint's own fields and one small write. `e2e:daemon-idle-enrolled` holds the bound that shows it.
- The sheet service and the watch outside the spine already leave `sheet/surfaces/` out (`pruneSheetDirectory`); a file written there every 10 s wakes neither, as the page registration shows.
- No wire, capability, offer or `RL2_PROTOCOL.minor` moves.

**Does not touch.** The page registration and its server; the Task Board's registration; `sheetCardsOffered`, the count, the push and the watch (C6.3's); desk-web; the wire and its pins; anything under `src/main/` or the renderer.

**Proves.** K1, K2, K3, K11 (its half), K12 (its half), K13 (its half). Behaviours its tests pin, beyond those:

- the file's url followed by `/s/<session>` is the address desk-web's `parseRoute` reads as that machine's session (V24's route);
- each of R6's conditions alone false leaves no file: not `org-listed`, `rl2.sheet-cards` withheld, the link not welcomed, no web origin, the endpoint stopped, a yield begun (still `releasing`) or in force (`yielded`); a cold or a `refused` spine leaves it; and with all true the file's `heartbeatAt` advances at each beat;
- the list is `HubLink.relayedProjects()` filtered, sorted and cut (R8): a project the fake sminos hellos is named, and none are named after its RL10 connection ends, each before the clock is advanced;
- the link's end, a key change, a standing lost with the link still up, unenrolment and `stop()` each remove the file in that step, and the spine's yield at that state, written again when the older app is gone; a removal that fails leaves a file whose heartbeat no longer moves; a file at the name that names another pid, a link or a file past the bound is left as it stands;
- the page registration is written and removed exactly as before with the cards registration beside it, and with the page off (`MAWS_SHEET_PAGE=0`) the cards registration is still written;
- an endpoint given no sink, and every existing endpoint suite, write nothing under any home.

**Gate.** Class 1a, `e2e:remote`, `e2e:lane-a` and `e2e:daemon-idle-enrolled` on the milestone's head.

### M3 — Live on the second Mac over a real SSH connection, the acceptance as written, the record

**At its end.** On the second Mac, terminal sessions started through the hop have each taken the tool §S5 and the acceptance say, for the reason R12 names; the session the phone reaches printed the address of its sheet, a browser driven as the paired phone opened that address and answered, and the agent received the answer; the older plugin beside the new file had today's tool; the file was gone when the link was. The times are in "As run", and every clause of the table above has its evidence named.

**Touches.** New: `test/live/sheet-reach.live.test.ts` in the `live` project, built on C6.3's rig and its support (reused, not copied: what it needs of `sheet-phone.live.test.ts` moves to `test/live/support/` if it is not there); `test/live/support/ssh-hop.ts` (the rig's `sshd`, its keys and the pane's command) with a unit suite for what of it runs without a network (the command lines it composes). This document's Progress, "As run" and retrospective; `docs/tech-debt-tracker.md` for a limit accepted.

**Decisions.**

- R14, R15, R16.
- The hop's pane runs the `ssh` client with a forced terminal, no configuration file, the scratch key alone, the scratch known-hosts file and no agent; the remote command starts the session from the rig's env file under `env -i`, as C6.3's panes do, carrying across only `SSH_CONNECTION` and `SSH_TTY` as `sshd` set them. The rig's `sshd` listens on loopback only, takes the scratch `authorized_keys` alone, and is ended with the run; its teardown is in the run's process-tree check (C6.3's M7: nothing runs under the scratch root at the end).
- A session's reason is read from its engine's debug file (`--debug-file`, the mod's `sheet: …` line), as C2's and C5's live checks read it.
- The private session is made private by sminos's own write of a record's policy (the `sminos access` verb, or the function it calls, from the checkout under the scratch environment), never by editing a record's file.
- The older plugin is a second doperpowers checkout at the first parent of M1's merge commit.
- Times are one observation each. Steps 0 to 3 and 8 to 10 spend no model call.

**Does not touch.** The owner's profile, home, sminos home, `~/.ssh`, org or phone; the Mac's system `sshd` and its configuration (but under R14's fallback, where it is used as it stands); any deployed hub.

**Proves.** K1 to K9 and K13 live, as the table says. The steps and what each must show are Concrete Steps.

**Gate.** Class 1a on the head the run names; the live run by hand on the second Mac.

## Concrete Steps

**Before any command:** the first paragraph of "Constraints on every milestone". Nothing is installed, built or run on the machine an executor works on; gates test a pushed commit.

**M1.** In doperpowers, in a worktree of `origin/main` on branch `question-sheet-c6-4`:

    python3 sminos/tests/sheet-contract.gen.py            # after editing it: writes the set
    python3 sminos/tests/sheet-contract.gen.py --check    # prints nothing and exits 0
    ci-gate --gates sminos,sminos-suites-a,sminos-suites-b,sminos-suites-c,sminos-mods,version-bump,shell-lint

Expect `GREEN <run-url>`; a `FAIL` names the gate and its log. RED first, on a throwaway commit holding only the tests: the suiting vectors fail on the version-2 example ("not taken"), and the choice's case for a reached session under SSH fails with `today` where `sheet` is expected. Then the pull request, the branch review, and the merge when its gates pass:

    gh pr merge <n> --auto --merge --match-head-commit <sha>

Record in Progress: the merge commit, the pull request's number, the sminos version, and `digest` from `sminos/types/sheet/MANIFEST.json` at that commit.

**M2.** In MAWS, this worktree. First the pin, by `test/fixtures/sheet/PROVENANCE.md`'s own procedure, from M1's merge commit:

    git fetch origin && git merge origin/master
    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <merge commit> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

then the row in `PROVENANCE.md`, then:

    scripts/ci-gate.sh "$PWD" --gates static,unit,probes --class1a linux
    scripts/ci-gate.sh "$PWD" --gates e2e:remote,e2e:lane-a,e2e:daemon-idle-enrolled --class1a linux

The pin's commit is green on its own before the writer is begun (it moves `delivery.test.ts` and `surface-schema.ts` and nothing else). RED first for the writer, on a throwaway commit holding only its tests: the endpoint's case fails with no file where a version-2 file is expected.

**M3.** On the second Mac, with this branch's head built (`pnpm install && pnpm build && pnpm --filter desk-web build`), `<new>` a doperpowers checkout at M1's merge commit and `<old>` one at its first parent:

    TMPDIR=/tmp/<a new directory, made first> \
    SHEET_LIVE_DOPERPOWERS=<new> SHEET_LIVE_DOPERPOWERS_OLD=<old> SHEET_LIVE_OUT=/tmp/<a new directory> \
    SHEET_LIVE_PORT=<a free port> SHEET_LIVE_SSH_PORT=<a free port> SHEET_LIVE_MODEL=haiku SHEET_LIVE_BUDGET=<what is left of 0.25> \
    ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… \
      MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-reach.live.test.ts

`SHEET_LIVE_BUDGET` names what is left of R15's cap, not the cap: each run's spend is written in Progress when it ends, and the next run is given the remainder (the rig prices only its own scratch). `TMPDIR` is a scratch directory because the rig refuses a run whose temporary directory is the account's (`assertScratch`). Assumed of that Mac: `/usr/sbin/sshd`, `ssh`, `ssh-keygen` and `tmux` are present, and a process may listen on a loopback port. Each step writes a line of `steps.jsonl` under `SHEET_LIVE_OUT` with its evidence. `<cards>` is the cards registration's name, `<page>` the page registration's, R and U two scratch projects, each with its own `.smns`.

0. *The hop alone, no model call.* The rig's `sshd` starts; a pane through the hop prints a `SSH_CONNECTION` that is not empty and reports that its standard input is a terminal. A failure here stops the run and names R14's fallback.
1. The hub starts in process and serves the page; the daemon starts over the scratch with the local page on, enrols and is listed; its `h2` lists `rl2.sheet-cards`. Within 10 s of the hub's welcome, `<new>`'s `sminos sheet surfaces --json` lists `<page>` (version 1, `local`, alive) and `<cards>` (version 2, `remote`, alive, `url` the hub's origin with `/cards/<the daemon's machine ref>`, `projects` empty). The time from the welcome's log line to the file is noted.
2. The fake sminos says the log-plane `hello` for R's id, read from the scratch as `<new>`'s sminos names it. `<cards>`'s `projects` is then that one id, well inside one beat. The time is noted.
3. *The older plugin, no model call.* `<old>`'s `sminos sheet probe --session <a new uuid> --remote`, in the scratch environment, prints `"surface": null`; `<old>`'s `sminos sheet surfaces` lists `<page>` alone. A session of `<old>`'s plugin started through the hop in R with the setting on logs `sheet: today: no remote surface is alive`.
4. *The session the phone reaches.* The browser pairs a `web-cards` device with a virtual passkey. A session of `<new>`'s plugin is started through the hop in R with the setting on: its debug line is `sheet: sheet (terminal): the surface <cards> is alive and suits`. The fake sminos states it as a lane A member owned by the paired member. It is asked to put one question on its sheet: the pane's line reads `1 open question · <hub origin>/cards/<machine ref>/s/<its session id>`, and the hub holds one push for it. The browser opens the address copied from the pane: the question's card is drawn. It is answered and sent under one gesture; the card reads accepted, the agent's next message quotes the answer, and the inbox's line reads `by: 'desk'`. The times from the gesture to `ack` and to `done` are noted.
5. *Not relayed.* A session through the hop in U, setting on: `sheet: today: no alive remote surface names this session's project`. Asked to ask a question, it raises today's dialog in the pane, which is dismissed there.
6. *Private.* A session is started in R without the hop and with the setting off, made private (M3's Decisions), and stopped. Resumed through the hop with the setting on, it logs `sheet: today: this session is private`.
7. *A sheet to drain.* A session is started in U without the hop, with the setting on, takes the sheet by the local page, is asked to put one question on it, and is stopped. Resumed through the hop, it logs `sheet: sheet (terminal): the sheet holds questions, outcomes or queued lines`, and its line reads `1 open question · the page is unreachable: sminos sheet show <first 8 of its id>`.
8. *At the Mac.* A session in R without the hop, setting on, logs `sheet: sheet (terminal): the surface <page> is alive and suits`, with `<cards>` alive beside it.
9. *The link.* The hub is stopped. From the daemon's log line that the link ended, `<cards>` is absent from `sminos sheet surfaces` in the same second (noted), and `<page>` is still alive. A session started through the hop in R then logs `sheet: today: no remote surface is alive`.
10. Everything is stopped: the daemon (which leaves no registration of its own), the panes, the rig's `sshd`. No process names the scratch.

**As run** (filled by M3):

| step | time (ms) | beside which bound | on which heads |
|---|---|---|---|
| 1 · the welcome to the file | 7 | `SHEET_REACH_BEAT_MS` 10,000 | MAWS `e0284830a` (built, run and gated); doperpowers `d2e1c5e9f` (new), `7802e4bc9` (old) |
| 2 · the hello to the id in the file | 7 | `SHEET_REACH_BEAT_MS` 10,000 | same |
| 4 · the put, gesture to `ack` | 35.8 | `ACK_MS` 10,000 | same |
| 4 · the put, gesture to `done` | 497 | `SHEET_DONE_MS` 40,000 | same |
| 9 · the link's end to the file gone | 0 (the removal is logged in the step that ends the link); `sminos sheet surfaces` read it absent 243 ms after, inside the 1 s step 9 asks | 30,000 (X4) | same |

The run of record is 2026-12-02T01:39:44Z on `e0284830a`, the head class 1a (run 46788828480, docs and lint included) and `e2e:remote`, `e2e:lane-a`, `e2e:daemon-idle-enrolled` (run 46789199032, the idle bound measured validly) are green on: every step passed and the teardown left nothing. The first passing run, 2026-12-01T23:42:50Z on `bedbc3929` (built from `86eea852a`), gave 6, 6, 37.9, 467.2 and −1 with 228 ms; the branch reviews then tightened the rig (below) and the run was made again on the reviewed head. Every step passed and the teardown left nothing in both; times are from `mawsd`'s millisecond log lines (1, 2, 9) and the page (4). The hub in process closes its socket at once (1006), so step 9 measures the in-step removal, not R6's silent-link lag. The clauses' evidence: K1 and K2 steps 1 and 2 (`projects` empty before sminos's hello, the one id 6 ms after); K3 step 9 and step 10 (a clean stop leaves no registration); K4 step 3 (`<old>`'s probe `surface: null`, its list the page alone, its session `today: no remote surface is alive`); K5 and K6 step 4 (the pane's line exact, the browser opening the address cut from it, one push, one gesture, `by: 'desk'`, the agent quoting the answer); K7 steps 5 (today's dialog raised and dismissed in the pane) and 6; K8 step 7; K9 steps 7's first session and 8; K13 steps 3, 9 and 6's first session (the setting off). Seven runs spent US$0.0310 of R15's US$0.25: on `86eea852a` the dry run of step 0 and steps 0 to 3 (US$0 each), then all steps stopping at step 6 (US$0.00685); on `1f7f785f2` stopping at step 7 (US$0.00617); on `bedbc3929` passing (US$0.00527); on `87930101c` stopping at step 5 (US$0.00364); on `e0284830a` passing (US$0.00910).

What the run settled in the rig: the hop's `sshd` runs unprivileged on loopback (its audit and login-record warnings are harmless) and sets `HOME` and `ZDOTDIR` to the scratch, so the account's login files are never read; the rig refuses a `<new>` that is not `PROVENANCE.md`'s commit and an `<old>` that is not its first parent; the fake uplink keeps the welcome's capabilities through sminos's own `keep_capabilities`, as the real uplink does, without which `sminos access … private` refuses (the endpoint "advertised no `access`"); the phone is paired at step 4, so step 1's `h2` is shown by the file, which R6 writes only while the capability is listed, and by the page's `h2` at step 4; and step 7's line is read up to the spaces before the terminal's right-edge marker. After the reviews the rig also asserts the phone's accepted receipt apart from the delivery and the first assistant text after it; finds step 5's call by the question the dialog drew in the pane (the engine writes today's tool call to the transcript only with its result), with no result before the Escape and the cancellation after; holds step 9's listing to 1 s; refuses before any spending step a model that is not Haiku, a gateway off loopback and a malformed `SHEET_LIVE_UNTIL`; ends only the process trees it still owns, the hop's included; and names R14's fallback when the hop's login or terminal fails as well as its listener. C6.3's rig moved its shared pieces to `test/live/support/cards-phone.ts` and was type-checked and linted, not run live again.

**The landing.** After M3's steps have passed on the head: the branch review, then the pull request for M2 and M3's rig with `--gates all` on its head. It is merged by the dispatcher. The merge is bound by no order; a machine's swap to a build from it is, and by the order C6.3's landing already set: the hub's deployed web app holds C6.3's session address (`/cards/<machine ref>/s/<session>`) and its sheet cards before a machine runs a build that writes the registration, since otherwise a terminal prints an address the deployed page does not know. A build that has this child has C6.3's count too, so the one condition holds both.

## Outcomes & Retrospective

**What shipped (2026-12-02).** The acceptance held as written, and every clause has its evidence ("The acceptance, by clause"; "As run").
- **doperpowers #702** (merge `d2e1c5e9f`, sminos 1.73.0) publishes the set at version 2 with §S2's changes and no others. It also gives sminos's two readers R9's one suiting rule, and the choice under SSH: the sheet only where an alive cards registration reaches the session, with an exact reason otherwise.
- **This branch** pins that set and adds the endpoint's cards registration, alive exactly while R6's conditions hold.
- **The live run** went over a real SSH connection on the second Mac. A session the phone reaches took the sheet, printed its card's address, and was answered from the browser paired as the phone. The older plugin beside the new file kept today's tool. A session in a project not relayed kept today's tool, and so did a private one, each with its own reason. A session with a sheet to drain took it. A session at the Mac kept the local page. The file went in the same step as the link. Seven runs spent US$0.031 of the US$0.25 cap.

**What the reviews changed.** Every defect the reviews found was in a boundary the spec had named but not fully cut.
- **sminos's facts.** These had to fail closed at every read of their own:
  - a pending launch claimed between two reads;
  - a time bound that a resolver's `except Exception` swallowed;
  - an inaccessible path, or a dangling pending link, read as absent.
- **The writer.** Its conditions had two edges the spec had not named:
  - a hub attempt that ended during its own project replay still told `welcome`;
  - a yield refuses new commands while the spine's state is still `releasing`, so R6's "not `yielded`" became "no yield begun or in force".

Each was fixed with a regression before landing. Two cases were weighed as rare or development-only and are in the tracker: an RL10 connection replaced behind a frame in flight, and a development daemon's cold spine with a bundle rebuilt in place.

**What surprised us.**
- The Task Board's `board_of` had borrowed the sheet's `suiting`. It now keeps the version-1 rule as its own.
- The engine's module loader takes `$.env.get` only with a literal name.
- The engine writes today's tool call to the transcript only together with its result.
- The fake uplink must keep the endpoint's welcome capabilities, through sminos's own `keep_capabilities`, before `sminos access` will set a session private.
- An unprivileged `sshd` on loopback gives a real terminal on macOS. R14's fallback was never needed.
- The `docs` job ran only on docs-only trees until master's #949.
- The Linux class 1a runners often cancelled jobs at their 30-minute limit; reruns of the timed-out jobs passed.

**For the next child.** A live rig's assertions decide what a run proves. The first passing run here would also have passed through two regressions that the reviews then named:
- a phone that never shows the receipt;
- a dismissal that matched the prompt rather than the dialog.

Write the strict assertion first, and make the run admit nothing it would not want to spend on.

## For the composite's writer

State, like Progress: each sentence of the composite, read at the parent pin, that this child's document finds false or incomplete, with the replacement proposed.

None open. The eight entries written at `59c9c2a82` were taken as proposed into the composite and its parent at `c74fbd4d2` (MAWS #942, master `b765b7d66`), and the two calls for the owner are settled: R9's consequence as the parent's rule is written, and R15's cap of US$0.25.

**What a later reader finds here:** the letters this document took are R (decisions), §S (interfaces) and K (acceptance clauses).
