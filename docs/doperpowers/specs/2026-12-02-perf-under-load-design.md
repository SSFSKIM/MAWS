# Performance under load: MAWS stays light with many sessions live

> **Ticket:** board ticket #951, "Performance under load". Its "What done looks like" is the contract; Acceptance restates it as checks.
>
> **Root:** `docs/charter.md`. D-1 binds (the engine is driven over its wire, never patched). §4.4's session process policy is amended by the owner's ruling recorded on the ticket (DL-8), with the charter entry M14 writes. X1 (the event graph) keeps every event, id and order. X2 (validation on both sides of the IPC) holds: the renderer still validates every event it delivers. X13's ring and replay rules hold.
>
> **Parent pin:** master `175ae9bb6`. Every statement about the code below was read at that commit.
>
> **Branch:** `ux-wave/perf-under-load`, landing in three parts (Sequencing).
>
> **Research:** a cost map of MAWS and a survey of T3 Code and Claude Desktop, both of 2026-12-02, written on master `ed0b7a8a8`. They are held with the ticket's session and not in this repository, because they cite paths on a person's machine. Every finding this spec relies on is restated in "What is known", with its kind of evidence.

## Purpose

MAWS supervises many Claude Code sessions at once. On a supervising day the person has about ten sessions live with two or three streaming, about five session tabs open, and the files tree, the editor and diff, the task board, comments and channels and the browser panel open beside them; usually no terminal. Today that load costs several gigabytes of memory and a steady share of a core even when nothing on screen moves: engines that sit idle behind open tabs, browser pages nobody looks at, streams parsed for sessions nobody shows, status heartbeats, polls and re-renders.

After this work the cost follows what the person is using. An idle session, a hidden tab and a closed panel cost close to nothing; a streaming session costs in proportion to what of it is on screen; and the app stays responsive while several sessions stream. Nothing the person relies on is lost: every surface behaves as before, and the few changes they can see are listed in "What the person will see change" and shown to the owner before each landing.

How to see it working: one command runs a repeatable load scene on the Mac mini and prints, per process and per phase, memory, CPU, renderer long tasks, message volume and subprocess spawns, next to the same scene on the commit before. Every claimed win in this document is a line of that output.

## Progress

- [x] (2026-12-02) The owner's load recorded on the ticket; research done (the cost map and the reference survey).
- [x] (2026-12-02) The owner's rulings on engine release and browser tab suspension recorded on the ticket (its comment of 2026-12-02 03:45Z), each as recommended. This spec takes them from that record (DL-8, DL-9).
- [x] (2026-12-02) The design decisions within the owner's scope made by the UX wave's session (Decision Log); this spec written and self-reviewed.
- [ ] Independent reviews of this spec: an adversarial buildability review and a design review (DL-11).
- [ ] M0: the probe: every process can report itself.
- [ ] M1: the load scene, its groups, the baseline and the memory attribution.
- [ ] M2: the render-count gate.
- [ ] Landing 1 (M0 to M2): the xhigh review panel, the whole Mac set, merge.
- [ ] M3: one delivery per event; an unshown stream costs a pre-scan.
- [ ] M4: the transcript store notifies by key; what it retains is bounded.
- [ ] M5: the streaming row highlights incrementally, off the main thread.
- [ ] M6: spike: finished markdown parsed once across remounts.
- [ ] M7: the quiet shell: the sidebar, hidden surfaces and shared clocks.
- [ ] M8: browser tabs suspend after ten minutes unseen.
- [ ] Landing 2 (M3 to M8): the visible changes shown to the owner, the xhigh review panel, the whole Mac set, merge.
- [ ] M9: git and files follow signals. It may start before #940 lands (Sequencing).
- [ ] #940 (`ux-wave/continued-session`) on master, and master merged into this branch. M10 to M14 wait for this line.
- [ ] M10: the idle heartbeats.
- [ ] M11: stream cadence follows what is shown.
- [ ] M12: the engine host's per-frame work and the append chain.
- [ ] M13: the daemons' memory.
- [ ] M14: engine release after idle time, with the charter entry.
- [ ] M15: acceptance.
- [ ] Landing 3 (M9 to M15): the visible changes shown to the owner, the xhigh review panel, the whole Mac set, merge.

## Terms

- **Live session:** a session whose engine process is running. **Streaming:** its engine is emitting a turn's output. **Idle:** live, with no turn, no background task or workflow, no pending request, no queued message and no held peer message (`src/engine-host/budget.ts` `isIdleRow`).
- **Engine:** the `claude` process of one session, with its MCP server children: a process tree of 270 to 420 MB when idle (charter §4.1's measurement).
- **Engine host:** the process that owns every engine on the machine (`src/engine-host/`). **mawsd:** the machine daemon that starts the engine host and the pty host and carries their traffic (`src/mawsd/`). **Spine:** the session index, git, files and board services that run inside mawsd (`src/services/`). **Main:** Electron's main process (`src/main/`). **Renderer:** the app window's page (`src/renderer/`).
- **Hop:** one process boundary a message crosses. A streamed event goes engine, session host, engine host, mawsd, main, renderer.
- **Shown:** a session is shown when some client draws its live stream right now: the session of a pane's active tab in a window that is not hidden, a side thread drawn beside it, or a remote reader subscribed to it. It is what `session.setVisible` already reports (`src/shared/spine/view.ts` `visibleSessions`). **Unshown:** live but not shown: a session in a background tab, or with no tab.
- **Interest:** the sessions the app holds open, sent to the engine host as `host.interest` (`src/main/sessions/interest.ts`): every session in a tab strip plus the shown ones.
- **Footprint:** a process's physical memory as macOS accounts it, read as `e2e:daemon-idle` reads it (`test/support/daemon-idle.ts` `readFootprints`).
- **Measured lane:** the Mac mini's exclusive runner, where a group on `MEASURED_E2E` in `.github/workflows/gate.yml` runs alone after the desktop has settled. It is reached only through `scripts/ci-gate.sh`.
- **Peer build:** a second checkout the gate builds beside the tested one in the same job (`MAWS_E2E_PEER_ROOT`; `scripts/ci-gate.sh --peer-exact <sha>`), which `e2e/support/launch.ts` `launchMaws({ root })` runs in the tested build's place. `e2e:cross-build` uses it today. A peer must be an ancestor of master.
- **Stub engine:** `test/support/latency-engine-stub.mjs`, a real process under a real session host that speaks the engine's wire and answers controls itself, selected with `MAWS_E2E_ENGINE_BIN`. It calls no API.
- **Counted metric:** a number of things that happened (messages, bytes, listener runs, React commits, subprocess spawns). It barely moves between runs. **Sampled metric:** CPU time, footprint, heap, frame time, event-loop delay. It moves with the machine.
- **A/B/A:** one job runs the scene on the base build, the tested build, and the base build again.

## What is known

Evidence kinds: **[M]** measured, with where; **[F]** read in the code at the parent pin; **[I]** inferred from the code, an order of magnitude at best. Nothing below has been measured under this load: no instrument has ever run MAWS with many sessions open, and nothing samples main or the app window's renderer over time. That is why M1 comes before every optimization, and why most milestones open with an entry check (DL-3).

| # | Cost | Scales with | Expected size at the owner's load | Evidence |
|---|---|---|---|---|
| K1 | Engine process trees. The memory budget is 25% of RAM and rarely binds at ten sessions; the idle release skips every session that has a tab (`src/engine-host/idle-release.ts`, `src/main/sessions/interest.ts`). | live session | 2.7 to 4.2 GB idle | [M] 2026-09-28, charter §4.1; [F] the policy |
| K2 | The daemons on a real profile: mawsd 411 MB and the engine host 433 MB with the app quit and one idle session, against 29 to 39 MB and 60 to 66 MB on a scratch profile. Not attributed. | history, then load | about 780 MB | [M] the tracker's row of 2026-11-12 on P5's acceptance 14 |
| K3 | Browser tab renderers. A hidden tab keeps its page and process; only closing, the cap of 12 loaded tabs or the 2 GiB soft cap unloads one (`src/main/browser/tabs.ts`, `memory.ts`). | loaded tab | 0.6 to 1.4 GB | [M] 114.5 MB for a toy page; [I] count |
| K4 | Renderer retention: a transcript's entry is kept after its tab closes; `seen` in `src/renderer/src/transcript/model/reduce.ts` holds every applied event id, deltas included; `HistoryPager.held` in `src/renderer/src/transcript/source/older.ts` holds every delivered event of a long transcript; the sessions store holds every indexed session and copies its Map per write. | sessions opened, deltas | 100 to 600 MB over a day | [F] mechanism; [I] size |
| K5 | Git and files of the shown checkout: a pass is 4 `git` spawns; a root unread for 5 s is read again (ticket #908's guard against dropped FSEvents); on macOS the recursive watch has no prune, so ignored paths trigger passes; the session cards read a full patch and keep only the file counts; Review re-reads and re-highlights behind a collapsed panel; mawsd lists every held directory every 2 s, including the parent of every file tab of every session. | mounted surface | 100 to 300 spawns/min | [F] mechanism; [I] size |
| K6 | The shown streaming row: the highlight cache in `src/renderer/src/transcript/view/markdown/code-plugin.ts` is keyed by the whole code string, so each delta inside a fence re-tokenizes the whole block on the main thread; three whole-text passes per batch; every mounted assistant row of the open turn re-renders per batch. | shown stream × delta × length | 10 to 25% of a core while a long answer streams; long tasks past about 100 lines of code | [F] mechanism; [I] size |
| K7 | Fan-out with no filter: every session's batch (one every 16 ms while it streams) crosses every hop and is sent to every window; in the renderer each `client.on` registers its own bridge listener, so about 8 listeners each take their own copy and zod parse of every batch of every session (`src/preload/bridge.ts`, `src/renderer/src/ipc/client.ts`, `src/main/ipc/events.ts`). | streaming session × listeners | 50 to 150 messages/s, about 1,000 listener runs/s | [F] mechanism; [I] size |
| K8 | Idle heartbeats: each live session's full status is re-published every 10 s because the memory sample is part of it (`src/engine-host/process-table.ts`, `session.ts`); the engine asks for the composer's text every 30 s per session; a machine-wide `ps` with command lines runs every 10 s. | live session | about 1.5 messages/s with nothing happening; `ps` about 1.2% of a core on a machine with 935 processes | [F]; [M] the `ps` cost and the 30 s period |
| K9 | The task board: a `sminos` read (a Python start, at least 0.135 s of CPU) every 4 s while the board page shows, and every 30 s always. | fixed | 3 to 8% of a core while the board shows | [F]; [M] per spawn; [I] total |
| K10 | The engine host's loop: two synchronous writes, a full status build and three zod parses per inbound frame; a 35 KB catalogue clone per `system` frame; each transcript append re-summarizes the file, writes the index and emits `session.changed`, which makes the renderer copy the records Map and recompute the sidebar over every record. | streamed frame | low steady CPU; loop stalls of 87 to 218 ms | [F]; [M] the stalls |

Already cheap, and kept as it is [F]: a hidden session tab is unmounted; the transcript is virtualized; tab labels, sidebar rows and cards read per-session selectors; git and files watches follow mounted surfaces, not sessions; terminals batch output and hold a WebGL context only while visible.

What the references do, where it shaped this design: Claude Desktop flushes a session's stream every 16 ms when it is on screen and every 250 ms when it is not, highlights code in a worker with per-stream grammar state, keeps one store per session, and reaps an idle engine after 15 minutes when nobody attends it. T3 Code releases an engine two minutes after its last turn whether or not its thread is open, has every list read a projection that ignores streaming-only fields, and gates on React commit counts because "counts barely move between runs".

## Design

### 1. Measure first

**The instrument has two parts.** The probe (M0) lets every MAWS process report its own memory, event-loop delay and counters to a file. The scene (M1) builds the owner's load on the stub engine and samples the whole process tree from outside. Neither adds an IPC name or a wire entry: the probe is switched on by an environment variable and writes files, and the scene reads them (DL-5). A measurement that changed the wire would perturb the thing it measures and would collide with every branch that touches the wire.

**The scene** (`e2e/load.spec.ts`) seeds and drives:

- a scratch profile at the owner's history scale: `test/support/spine-fixture.ts` `writeSpineFixture` at 5,000 sessions and 50 projects, because K2 and the sidebar's cost exist only at that scale;
- two long transcripts, 100 MB and 300 MB of JSONL from a new generator, which two of the ten sessions resume from, so the engine host's whole-history follow and the renderer's history pager are in play;
- as the project's folder, a linked git worktree of this repository made by the job (about 14,000 tracked files, `node_modules` present, a few uncommitted edits), so the git watch, the common `.git` watch and Review have real work;
- ten sessions on the stub engine, five of them in tabs;
- the panel with the Files tree (three directories expanded), two file tabs (one a file a streaming session keeps rewriting), Review, and one side thread;
- the offline board (`MAWS_SMINOS_CLI` set to `test/support/fake-sminos-board.mjs`, 50 tasks, its stamp moved every 60 s);
- the static channel fixture (`MAWS_E2E_CHANNEL`), which needs the harness build;
- six browser pages from `e2e/support/browser-server.ts`: one placed and five hidden (a static page, a 10 Hz timer, a WebSocket ping every second, a `requestAnimationFrame` loop, a heavy DOM);
- no terminal.

It runs in the foreground (`MAWS_E2E_FOREGROUND=1`: a covered window throttles and reports no frames) at 1728×1080.

**The phases**, about 28 minutes:

| Phase | Length | What happens |
|---|---|---|
| floor | 3 min | the app open, no session, panels closed |
| setup, then settle | 2 min after setup | the load above built |
| idle | 5 min | ten live, nothing streaming; in its last minute the panel is hidden |
| stream | 10 min | three sessions stream the realistic profile: one shown, one in a background tab, one with no tab. Inside it: a 60 s burst in the shown tab; a tab switch every 60 s; a 2 min stretch with the board page open; a 60 s stretch with the window hidden |
| cool | 5 min | nothing streaming |

A forced renderer GC and a heap reading mark every phase edge. After the cool phase, outside every measured window, the burst is played once more under a CPU profile of the renderer, and each daemon takes a 30 s CPU profile during a short replay of the stream; profiles perturb what they measure, so they inform the entry checks and are never compared.

**The stub's load mode** extends `test/support/latency-engine-stub.mjs`. The driver decides and the stub plays: a `user` message whose text is `load:<profile>:<seconds>` plays that profile for that long. Profiles live in `test/fixtures/load/stream-profile.json` as rates, mixes and sizes only, taken from the figures the cost map published (no content is copied from anyone's sessions; text is synthetic):

- `realistic`: a 60 s cycle of 20 s of text at 49 deltas/s (about 8 characters each, markdown with short code fences); 10 s of thinking at 30 deltas/s with a `thinking_tokens` system frame per delta; 3 s of `input_json_delta` at 40/s, then a tool result of 4 KB (every fifth cycle a 1 MB base64 image) and a file written into the folder; the rest idle with `ping` rows at two per second.
- `burst`: 50 deltas/s of markdown carrying one 150-line code fence.

In load mode the stub also appends each message to a real JSONL transcript under the scratch `~/.claude/projects` as the engine does (the summary, index and `session.changed` chain of K10 runs only if the file grows), asks `ui_prompt_read` every 30 s after `ui_attach` as the engine does, and can turn off its own per-delta sample write so the stub's disk work stays out of the readings.

**What is recorded.** Every 5 s, for every process of the tree: footprint, CPU time and wakeups through `test/support/daemon-idle.ts`'s readers, with the app's own processes labelled from `app.getAppMetrics()` and the detached ones from the process table by argv0. Stub engines are recorded and kept out of MAWS's sum; browser tab renderers are summed apart. From each process's probe: heap, event-loop delay and its counters. From the renderer: heap after GC at phase edges, long tasks throughout, frame intervals in 10 s windows during the stream and the burst only (the frame loop's own cost would spoil an idle window), and tab-switch click-to-paint. The machine's load pair voids a window as it does for `e2e:daemon-idle`.

**The primary metrics** are the ones Acceptance and every milestone's proof name:

| Id | Metric | Kind |
|---|---|---|
| P-idle | CPU seconds per minute in the idle and cool phases, per process and summed | sampled |
| P-stream | CPU seconds per minute in the stream phase, per process and summed | sampled |
| P-mem | footprint at the end of the cool phase, per process and summed; tab renderers apart | sampled |
| P-heap | the renderer's heap after GC at the end of the cool phase, and its growth across the stream phase | sampled |
| P-jank | renderer long tasks (count and total ms) in the stream phase; frame p95 in the burst | sampled |
| P-switch | tab-switch click-to-paint, median | sampled |
| P-msgs | messages and bytes per second at each hop, per streaming session and per idle session; listener runs and validations per second in the renderer | counted |
| P-spawns | subprocess spawns per minute, by binary and phase; directories listed per minute by the files watch | counted |
| P-commits | React commits per surface per 100 batches (the render-count gate, M2) | counted |

**The baseline** is three runs of the whole scene at M1's head, in the mini's idle half: each metric's median with its minimum and maximum, kept as a dated constant with the run ids in `test/support/load.ts`. M1's head is master plus the harness, and behaves as master does. The instrument's own cost is read once, at Landing 1: an A/B/A of M1's head against the master commit it is based on. That base has no probe, so its arms carry the outside readings alone (footprint, CPU, wakeups), which is exactly what shows whether the probe moves them.

**How a win is proven (DL-2).** No pass criterion is an absolute number.

- A counted win is one run after the change against the baseline's constant, and holds when the count is at or under the ratio the milestone states.
- A sampled win is an A/B/A in one job. Its base is the master commit the branch was last merged with (a peer must be a master ancestor), so a reading is cumulative over the landing's milestones so far. It reads `win` when the tested build is better than both base runs and its gap to the nearer one exceeds the gap between the two base runs; `worse` is the mirror; anything else is `same`; a window over the load limit is `void` and is run again. The step from the previous milestone's reading on the same base is reported beside it as indicative: it compares two jobs.
- A milestone lands when its counted proof holds, no primary sampled metric reads `worse`, and its e2e groups are green. A sampled `win` on the metric it targets is recorded when it shows. A milestone that moves nothing, counted or sampled, is reverted: it did not pay.

`scripts/load-compare.mjs` prints the verdicts and exits 0 whatever they are; the milestone's reviewer reads them, and a `worse` stops the milestone from landing. The load run does not fail a commit on a number by itself, because a sampled bound tight enough to mean something would flake on a shared machine. The standing automatic guard against regression is the render-count gate, which is deterministic and runs in class 1a (DL-4).

**What the mini cannot measure.** The real engine's tree under a person's plugins and MCP servers (the stub leaves it out on purpose; Session info already shows each live session's sampled tree, so it can be read on any working day); hidden browser tabs on real pages; and the daemons on a real profile, which M1's seeded profile approximates (§5, "The daemons' memory").

### 2. The entry check

Most costs in "What is known" are inferences. So every milestone marked **conditional** opens by reading the baseline, and the profiles taken with it, for the cost it attacks, and is built only if that cost reaches the floor:

- CPU: 1% of one core, averaged over the phase where it applies, in one process; or
- memory: 30 MiB of footprint, or of heap after GC; or
- responsiveness: a renderer long task over 50 ms it would remove, or an event-loop delay p99 over 50 ms in a daemon during the stream phase;

and in each case more than twice the baseline's spread for that metric (its maximum less its minimum over the three runs). A milestone under the floor is cut: Progress records the reading and the cut, and its text stays as the design that was weighed. A milestone not marked conditional is built whatever the reading, because the owner ruled it (M8, M14), because it is the instrument (M0 to M2), or because its mechanism is a verified fact whose fix is small and whose proof is a count (M3, M7, M10).

### 3. The renderer

**One delivery per event (M3).** Today each `client.on(name, listener)` registers its own bridge listener, so every listener takes its own context-bridge copy, zod parse and address lift of every event. The client instead holds one bridge subscription per event name, validates and lifts each payload once, and hands the same value to every listener of that name. For `session.eventBatch` listeners declare what they want, a session, a set of event kinds, or both, and the client reads the batch's `appSessionId` and its events' `kind` fields from the raw payload before validating: a batch no listener wants is dropped unvalidated, and one somebody wants is validated once. X2 holds: nothing unvalidated is ever delivered, and an invalid batch is dropped as it is now. The app-wide listeners that scan every batch for one rare kind each declare that kind; the per-session readers declare their session.

Considered and not taken: filtering in main, so an unwanted batch is never sent to the window. It needs a subscription protocol between each window and main, with a race at every reload, to save one structured clone per batch, and M11 divides those batches several times over for exactly the sessions it would filter.

**Stores notify by key (M4).** The transcript store is one zustand store whose every batch does `set({ entries: {...} })`, which runs every subscribed selector of every mounted view and row whatever session the batch was for. Its entries move behind a keyed store, where a write to one key runs only that key's subscribers, and the components that read `entries[key]` read through a keyed hook. The store's public methods and their semantics do not change. Claude Desktop's shape (a Map of per-session stores) and T3's (atom families) reach the same end; a keyed store in front of the existing one is the smallest step from here. This half is conditional: at the owner's load only a shown session writes to the store, so the cross-session cost may be small, and the renderer's profile decides.

**Retention is bounded (M4).**
- A block's delta ids leave `seen` when its `assistant.block.complete` applies; a late duplicate of such a delta must change nothing, which a test pins. If the reducer cannot give that guarantee for some event form, deltas are deduplicated by a per-block high-water mark instead; either way the id set stops growing with every delta.
- `HistoryPager.held` drops a block's deltas when the block completes, since the complete event carries the text; a rebuild from `held` derives the same rows, which a test pins.
- A detached transcript keeps its derived state only while it is among the 16 most recently shown keys (T3 remembers 16 threads; Claude Desktop 50 scroll snapshots). An evicted key keeps the reader's own state (what they expanded, where they follow) and drops its events and rows; it hydrates on return as any key does. The module-level source cache in `src/renderer/src/transcript/source/ipc.ts` is pruned with it.

**The streaming row (M5).** Code highlighting moves to a Web Worker that keeps the same Shiki engine and themes, so colours are unchanged, which a test pins by comparing the worker's tokens with the main thread's over a fixture of languages. The worker tokenizes incrementally: it keeps, per open stream, the lines already tokenized with the grammar state at the last complete line, recognises a request whose code extends a kept stream (same language and themes, and the kept text is its prefix), and tokenizes only what follows the last complete line. The plugin's interface to Streamdown does not change (`null` first, then the callback). The token cache is bounded by characters (1,000,000) and not by entry count, so one long block cannot fill it with its own prefixes. If the worker cannot start, or a request waits past 4 s, the main-thread tokenizer answers as today. The whole-text passes per batch (`holdBackTable`, `readMarked`) and the open turn's re-render scope are fixed in the same milestone where the profile shows them at the floor.

The shown row keeps its cadence: text still arrives per batch, about every 16 ms. Claude Desktop commits at 33 ms even for the session being read; taking that here would raise the delta-to-frame latency `e2e:local-latency-daemon` measures and change the feel of the session being read, which is a taste call nobody asked for (DL-10).

**Finished markdown parsed once (M6, a spike).** MAWS unmounts a hidden tab and virtualizes rows, so every tab switch and every scroll back re-parses every visible reply. T3 measured thread switches at 151 to 166 ms of parse time falling to 64 ms with a cache of parsed blocks. Whether Streamdown lets a finished block's parse be reused across mounts with identical output is not known, so this is a spike with promote-or-discard criteria, not a commitment.

**The quiet shell (M7).**
- The sidebar's list reads a projection of the session records that ignores fields that only move while a session streams (its transcript's size, its last-record time when the session is already first among its siblings, and the digest's streaming fields). An append to a session's transcript then changes no list and re-renders no row but the session's own. The sessions store moves behind the keyed store, so one record's change copies no Map of 5,000.
- A surface that is not shown does no work. One hook, `useShown()`, is false when the document is hidden, when a page (the board, Settings) covers the main region, or when the panel is collapsed to no width. Under it: a transcript surface freezes its rows and reads its state once on return; Review neither re-reads nor re-highlights, and reads once on return; the Files tree and file tabs release their holds after the tree's existing 5 s grace; the cards' diff read waits; row timers stop. Today the main region and the panel bodies stay mounted and rendering behind the board page and behind a collapsed panel.
- Row timers share one clock aligned to whole seconds that runs only while a label is mounted and shown (T3 measured three background chats falling from 3 frames/s to 1).
- The board store keeps its `board` object when a read returns the same content, so an unchanged board re-derives and re-renders nothing.
- `content-visibility: auto` with an intrinsic size on sidebar session and project rows; an audit of unqualified `:has()` selectors and of layout reads on the streaming path, fixed where found (T3 cut one restyle from 4,316 elements to 5 this way).

### 4. Git and files (M9)

Ticket #908 added the 5 s re-read days before this spec because FSEvents drops events outright, and no stat cheaper than `git status` sees a write anywhere in a worktree. That bound stays: a lost event still costs about 5 s. What changes is what each read costs and when reads run at all.

- A re-read is `git status` alone. The other three commands of a pass (`rev-parse`, `stash list`, `remote`) run only when the status differs from the last one, on a head, refs or index event, and on a root's first read.
- On macOS an event whose path the root's prune rejects (what git ignores, the object stores, nested checkouts) starts no pass. An event with no filename still does.
- The session cards ask for counts without the patch: `git.diff` gains an optional `patch: false`, under which the service runs `--numstat` alone and answers an empty patch.
- A files listing reuses the root's ignore rules until their inputs change, which the watcher already detects, so a listing spawns no git.
- With M7, no git or files watch is held for a surface that is not shown, so a hidden window costs no git at all.

Considered and not taken: backing the re-read off to 60 s in a quiet tree. It would make a dropped event cost a minute, undoing #908 for the case it was written for.

### 5. The engine host and the daemons

**Idle heartbeats (M10).**
- A status is re-published for a memory sample only when the sampled tree has moved by 2% or more since the last published value; the sample's time moving alone is never a change. The budget's own evaluation still reads every sample. With that, the per-sample rebuild of every row's status in `src/engine-host/supervision.ts` has nothing to do on a quiet sample.
- The 10 s process sample asks `ps` for `pid`, `ppid` and `rss` only. The command line, start time and state are read for the pids of session trees alone, when a reap or a holder check needs them. Reading every process's arguments is what makes the machine-wide `ps` cost what it does.
- Main's usage reader watches its directory and falls back to its 2 s `readdir` only when the watch fails (conditional on the floor).

The engine's 30 s `ui_prompt_read` ask is left as it is. After M3 it is one validated delivery per ask, a third of a message per second at ten sessions, and answering it anywhere but the composer would risk a plugin-facing behaviour for nothing measurable. What issues the ask every 30 s (the engine itself or a mod) is not established, and does not need to be for this.

**Stream cadence follows what is shown (M11, conditional).** The engine host flushes every session's events 16 ms after the first. For a session nobody shows, it flushes after 250 ms while the pending batch holds only deferrable events; any other event flushes the whole pending batch at once, so a request, a turn's end or an attention item is never delayed and order is kept. A kind is deferrable when it only extends something already announced (text, progress, counters) and raises no attention item, lifecycle change or notification: `assistant.block.delta`, `tool.progress`, `subagent.progress` and `workflow.progress`, and any other kind M1's counters show arriving at more than 5 per second per session that meets that test (what a `thinking_tokens` frame becomes is the likely one). The list is one constant. A session becoming shown flushes at once and returns to 16 ms. Events are not merged or dropped: the same events with the same ids and seqs arrive, in fewer messages, so X1, X13's ring and every replay path are untouched. The host learns the shown set from an optional `shown` list on `host.interest`; a client that sends none (an older app) has all its interest treated as shown, which is today's behaviour, and mawsd lists as shown every session a remote reader subscribes to.

Considered and not taken: merging consecutive deltas of one block into one event, as Claude Desktop does. It divides per-event work as well as per-message work, but it changes which events exist, and the ring, the journal's replay and id deduplication all key on them.

**Per-frame work and the append chain (M12, conditional).**
- The catalogue is cloned only after the revision check says it changed.
- The per-frame status build and stringify for the change signature is replaced by marking the status dirty where it is written.
- A transcript's summary is recomputed at most once a second per file while appends continue, trailing; the index emits `session.changed` for a record whose only moved fields are its transcript size and last-record time at most once every 2 s per session, trailing.
- The journal's rows of one loop turn are written in one synchronous write, before any ack or emit of that turn, so the order "journalled before acknowledged" holds. This item alone is taken only if the engine host's own reading reaches the floor.

**The daemons' memory (M13).** M1 produces the attribution: heap summaries of mawsd, the engine host and main at each phase edge on the seeded profile, and the split of resident memory between used heap, heap V8 holds beyond use, external buffers and the rest. M13 then takes each suspect the attribution shows at the floor, by the mechanism decided here:

- the event ring is capped by bytes (8 MiB per live session) as well as by count; older ranges rebuild from the journal, as an exited stream's already do (`EXITED_RING`);
- exited and released rows beyond `EXITED_ROWS_MAX` are dropped with their per-session maps;
- the spine's per-session `seen` sets and the `git.lsFiles` cache are bounded by least recent use;
- mawsd's idle collection treats a stream of batches as activity only for the session they belong to, so one streaming session does not hold collection off for the whole process (`src/shared/host/idle-collect.ts`);
- session records held in the spine's read model, main's mirror and the renderer are not deduplicated here: that is one design across three processes, and it becomes its own ticket if the attribution puts it over 100 MiB.

### 6. Engine release after idle time (M14; the owner's ruling as the ticket records it, DL-8)

An idle session's engine is released after an idle time, 15 minutes by default, whether or not its tab is open. A session holding a running turn, background tasks or workflows, a pending request, queued messages or a held peer message is never released, as §4.4 already says, and neither is one the person marked Keep running, as today. A released session keeps its row, its transcript and its tab with the quiet released mark, and Send resumes it transparently, as a budget release does today.

What exists, and what changes. The engine host already runs a clocked idle release (`src/engine-host/idle-release.ts`) while the app is connected (`RELEASE_WHILE_CONNECTED` in `supervision.ts`), but a row any client holds interest in is never due, so on a laptop only sessions with no tab are released, after the supervisor's own exit time (`supervisor.idleExitMinutes`, 10 minutes). Charter §4.4 describes that clock only while no app is connected; P5 (O2 M2) extended it to sessions with no tab while the app is open, and the charter entry below brings the text up to both. The change, on the laptop role only:

- interest no longer holds a row or restarts its clock. The clock starts at the latest of: the row becoming idle by state, its Keep mark clearing, and the release's activation;
- the idle time is its own machine setting, `engine.idleRelease.minutes` (15 by default; null is never), carried to the host as an optional `releaseIdleMs` on `host.configure`. `supervisor.idleExitMinutes` goes back to meaning only when the supervisor itself exits. A session with no tab is therefore released after 15 minutes where it was 10: one clock, one setting;
- a server's 24 hours and its use of interest are unchanged, and so is the memory budget.

The setting's row sits beside the supervisor's in `src/renderer/src/settings-tab/SupervisorSettings.tsx`: label "Release idle sessions after", choices "5 minutes", "15 minutes", "30 minutes", "1 hour", "Never"; help "A session with nothing running is stopped after this long and resumes when you send. Sessions with a turn, background work, a pending request or queued messages are never stopped."

Expected: 270 to 420 MB back per idle session after 15 minutes; at the owner's load, with about seven of ten sessions idle, 1.9 to 2.9 GB.

The cost the ruling was made without: how long Send takes on a released session with a long transcript. The stub starts at once, so the load scene cannot say. M14 measures it on the pinned engine against the loopback Messages stand-in that `e2e:prestart-engine` uses (nothing is spent), for transcripts of 1 MB and 100 MB. If the 100 MB median from Send to the first row exceeds 5 s, the number goes to the owner before the landing: an approval given before a cost was known does not settle the question once it is.

The charter entry M14 writes into `docs/charter.md` §19, with §4.4's sentence amended in the same commit. It cites the ticket's record of the ruling, which is where the owner's own words are kept:

> 2026-12-02 (the owner's ruling, as board ticket 951 records it; `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`, DL-8): §4.4's "memory-budgeted, never a fixed timer" is amended. On a laptop an idle session's engine is released after an idle time, 15 minutes by default (`engine.idleRelease.minutes`; null is never), whether or not its tab is open; a session with a running turn, background tasks or workflows, a pending request, queued messages or a held peer message is never released, nor one marked Keep running; a released session resumes transparently on Send. Why: at about ten live sessions the 25% budget rarely binds and every session in a tab strip was held, so idle engines kept 2.7 to 4.2 GB. The clock itself is P5's (O2 M2), which released a session with no tab while the app was connected and left that question open to the owner; this ruling keeps it and extends it to sessions in tabs. The budget, a server's 24 hours and the supervisor's own idle exit are unchanged. The alternatives the owner was given: a lower budget with macOS memory-pressure signals; no change.

### 7. Browser tabs suspend when unseen (M8; the owner's ruling as the ticket records it, DL-9)

A browser tab not shown in any window for 10 minutes is suspended: its page's process is discarded and the tab keeps its URL, title, favicon and zoom, exactly the state a tab suspended by the cap has today (`TabStore.suspend`). On return it loads again with its scroll position restored. Never suspended: a tab an agent is driving (under a debugger lease, `driven`), one playing audio, one downloading, one loading, and any tab the cap's own rule already spares (`TabStore.capVictim`'s eligibility: an internal tab, a tab inside takeover grace).

- The check runs on the memory sampler's existing 15 s tick; no new timer. The period is `BROWSER_IDLE_SUSPEND_MS` (600,000) in `src/shared/browser/tab.ts`.
- "Not shown" is measured from when the tab's view was last hidden, not from when it was last shown.
- Scroll and history are restored through Electron's navigation history: the entries and the active index are read before the view is destroyed and restored into the new view, which reloads the active entry with its page state. They are held in memory only and never written to `tabs.json`, because page state carries form contents. Where restore fails, the URL loads and the recorded scroll offsets are applied after load.
- No notice is sent to the session: the tab shows as suspended tabs do today.

Expected: about 115 MB or more back per hidden tab after 10 minutes [M for a toy page], and its timers and sockets stop. In the scene, five hidden pages go during the stream phase and P-mem's tab-renderer sum shows it in the cool phase.

### 8. What is cut, and why

- **One memory-pressure signal fanned out.** Its two large consumers were engine eviction and tab suspension, and the owner's rulings put both on timers. What is left are renderer caches this spec bounds by construction. A native dependency or one more poll for that is not worth it. It becomes worth it if a machine with less memory shows swapping under the scene after Landing 3.
- **A cap on live xterm instances.** The owner's load has no terminal, the scene has none, and an emulator's cost is unmeasured, so a win could not be proven here. Ticket at Landing 3.
- **Large payloads off the event stream.** Carrying a tool result's image as a reference changes X1's tool-result shape on the live path and on both replay paths. M13's byte cap on the ring takes the memory; what remains is the copy cost of a rare frame, which the scene's 1 MB image prices. Ticket at Landing 3 with that number.
- **The board's Python spawns.** The 4 s read while the board shows is the Task Board's own acceptance bound (a stopped session shows within 5 s), and its cost is `sminos`'s start, outside this repository. This spec takes only the unchanged-read re-render (M7). A cheaper liveness source belongs to the board's own track.
- **Filtering in main; merging deltas; a 33 ms cadence for the shown row; a 60 s git re-read.** Each is answered where its section weighs it.
- **Swapping the markdown parser or the highlighter** (T3's moves). T3 paid in colour fidelity for the highlighter, and Streamdown's plugin chain is load-bearing here.
- **The journal's growth, the documents database's fsync on the host loop, the phone page's heartbeat.** Each has its own tracker row and owner.

### 9. What the person will see change

Shown to the owner before the landing that carries each (the ticket requires it):

| # | Change | Landing |
|---|---|---|
| V1 | A browser tab hidden for 10 minutes reloads when returned to. Scroll and history come back; in-page state that lived only in memory (an unsaved form in a single-page app, a socket) does not. | 2 |
| V2 | A session not among the 16 most recently shown opens through its loading state on return, as on its first open of the day, rather than showing its previous rows first. What was expanded stays expanded. | 2 |
| V3 | A surface that was hidden (behind the board page, in a collapsed panel, in a hidden window) catches up in one step when shown. | 2 |
| V4 | Session info's memory figure and its sample time move when the figure moves by 2% or more, not every 10 s. | 3 |
| V5 | Anything that shows live text or progress of a session nobody has on screen updates up to four times a second, not every frame. | 3 |
| V6 | A session idle for 15 minutes shows the released mark even with its tab open, and its next Send pays a resume. Configurable; Keep running exempts a session. A session with no tab is released after 15 minutes where it was 10. | 3 |

## Decision Log

The standing record of the decisions this spec rests on. An entry is rewritten in place when its decision changes; history is git.

| # | Decision | By, when | Why |
|---|---|---|---|
| DL-1 | Measure first: M0 to M2 build the instrument and record a baseline at master before any optimization; every later milestone states its expected win and proves it as a before and after on the Mac mini. | the UX wave's session, 2026-12-02 | Nine of the ten ranked costs are sized by inference. |
| DL-2 | Measurements run only on the mini's measured lane, through `scripts/ci-gate.sh`. Pass criteria are relative: counts against the baseline, sampled metrics by A/B/A in one job against the gap between the two base runs. No absolute bound. | the UX wave's session, 2026-12-02 | The author's laptop is too loaded to measure on, jobs drift, and per-session costs sit near resolution. A check whose failure would not change what the person gets is not worth its cost. |
| DL-3 | Conditional milestones are built only if the baseline shows their cost at the floor (Design §2); a cut is recorded with its reading. | the UX wave's session, 2026-12-02 | Size against risk: an inferred cost that measures small does not pay for its change. |
| DL-4 | A render-count gate at unit level (React commits per surface while several sessions stream) is the standing regression guard, and runs in class 1a. | the UX wave's session, 2026-12-02 | Counts are deterministic and cheap anywhere; T3 gates on them for that reason. |
| DL-5 | The probe reports through files switched on by an environment variable. The instrument adds no IPC name and no wire entry. | this spec | The wire's generated files are where every in-flight branch collides, and a measured wire should not carry its own measurement. |
| DL-6 | Order against the branches in flight: M0 to M8 touch no file of #940 (`src/engine-host/fs/`, `src/services/index/`, `src/services/lane-a/`, `src/services/sessions/`) and none of #934's (main's `ssh*`, the machine menu, Settings › Org), and change no wire entry. M10 to M14 start only after #940 is on master and merged in. | the UX wave's session, 2026-12-02 | Those branches are in review; colliding with them costs both sides. |
| DL-7 | Three landings from the one branch name, each proven against the master commit it merges onto and each ending with the xhigh review panel: the instrument; the renderer and the browser; the daemons and the engine release. | this spec | Sixteen milestones on one long-lived branch would drift against a master that takes several merges a day, a comparison's base must be a master commit, and landing the instrument first puts the same instrument on both sides of every later comparison. |
| DL-8 | Engine release: an idle session's engine is released after a configurable idle time, 15 minutes by default, whether or not its tab is open; sessions with a running turn, background tasks or workflows, a pending request, queued messages or a held peer message are never released; a released session keeps its row and transcript and resumes on Send. Amends charter §4.4's "never a fixed timer". | the owner's ruling of 2026-12-02, as the ticket's comment of 03:45Z records it | Design §6. The alternatives put to the owner: a lower budget (about 15%) with macOS memory-pressure signals; unchanged. |
| DL-9 | Browser tabs: a tab not shown in any window for 10 minutes is suspended and reloaded on return with its scroll restored; a tab an agent is driving, or one playing audio or downloading, is never suspended. | the owner's ruling of 2026-12-02, as the same comment records it | Design §7. The alternatives put to the owner: on memory pressure only; never. |
| DL-10 | The shown session's stream keeps its per-batch cadence. Only what nobody shows is slowed. | this spec | The feel of the session being read is a taste call nobody asked to change. |
| DL-11 | Verification: this spec gets an adversarial buildability review and a design review before execution; class 1a and `e2e:desk-web` run on the pool at every milestone's head; each milestone's named e2e groups and its load comparison run on the mini; each landing runs the whole Mac set and ends with the doperpowers:review-code xhigh panel. | the UX wave's session, 2026-12-02 | "No behaviour lost" is an acceptance criterion, and the change spans every process. |
| DL-12 | Heap snapshots, CPU profiles and probe files are never committed, and none is ever uploaded from a real profile. The scene's own are of synthetic data; only their summaries (sizes by type and constructor, self time by function) are uploaded as artifacts. The stream profile holds rates and sizes only. | this spec | The repository is public, and a heap snapshot of a real profile holds transcripts. |
| DL-13 | The cuts of Design §8 stand as written there. | the UX wave's session and this spec, 2026-12-02 | Each is named with its condition for returning. |

## Acceptance

Each item is checked at the head named. Commands are in Concrete Steps. Where an item rests on a conditional milestone the entry check cut, the item's line in the final report carries the reading that cut it, and the reduced item goes back to this spec's author to accept or to take to the owner; it is never dropped silently.

1. **The instrument exists.** `scripts/ci-gate.sh . --gates e2e:load --runner macos` completes on the measured lane and its `measured-e2e-load` artifact holds `test-results/load/summary.json` with, for every phase, every process of the tree: footprint, CPU seconds per minute and wakeups; for main, mawsd and the engine host heap and event-loop delay; for the renderer heap after GC, long tasks and frame p95; and P-msgs and P-spawns. (M1)
2. **The baseline exists.** `test/support/load.ts` `LOAD_BASELINE` names a commit and three run ids, with each primary metric's median, minimum and maximum. (M1)
3. **An idle session costs close to nothing.** With ten live sessions idle and the window shown, P-msgs in the idle phase reads at most 0.5 events per second reaching the renderer in total (the baseline is about 1.5 [I]), and P-spawns prices the process sample at under a quarter of the baseline's. (M10)
4. **An unshown stream costs a pre-scan.** In the stream phase the two unshown streaming sessions cause, in the renderer, no validation and no listener run beyond one pre-scan per batch, and no React commit in any surface (P-commits case B reads 0); and at every hop each one's messages per second are at most a quarter of the shown session's. (M3, M11)
5. **A hidden or closed surface costs nothing.** With the board page covering main, P-commits for the main region and the panel reads 0; with the panel hidden, git spawns and files listings read 0 in that minute; with the window hidden, the renderer's CPU per minute in that stretch of the stream phase is no more than its reading in the settle window (nothing streaming) plus the gap between the two base runs there. (M7, M9)
6. **A shown stream costs in proportion to what is on screen.** During the 150-line fence burst the renderer reports no long task over 50 ms, and P-commits case A reads commits in the streaming row's subtree and the follow control alone. (M5, and the milestones that reach M2's targets)
7. **Engine release.** With the idle time at its default, a session left idle in an open tab shows the released mark after 15 minutes and its engine process is gone; Send resumes it and the reply arrives in the same tab; a session with a queued message, a pending request or the Keep mark is still live after 15 minutes. (M14)
8. **Browser tabs.** A tab hidden for 10 minutes has no renderer process and shows as suspended; returning to it loads the page at the scroll offset it was left at; a tab under an agent's lease, and one playing audio, are still loaded after 10 minutes. (M8)
9. **The whole is better and nothing is worse.** At each landing, the A/B/A of the whole scene against the master commit the landing merges onto shows no primary sampled metric `worse`, and the landing's report lists each primary metric's before and after. The aims, reported and not bars: P-idle halved, P-mem down by the engines and tabs released, no long task in the burst. (M15, and each landing)
10. **No behaviour lost.** At each landing `scripts/ci-gate.sh . --gates all --runner macos` is green but for failures the base already shows; and the rows of "What the person will see change" for that landing were shown to the owner before the merge. (each landing)

## Execution

**Verification (DL-11).** This spec gets two independent reviews before execution: the `doperpowers:adversarial-reviewer` agent on the buildability of the execution section, and a design review. The branch review is doperpowers:review-code at the xhigh rung (the panel), run once per landing on that landing's range. At every milestone's head: class 1a and `e2e:desk-web` on the pool. Per milestone: its named e2e groups and its load comparison on the mini.

What this costs, and what a cheaper bar would miss: about 20 hours of the measured lane across the work (three baseline runs at about 50 minutes each; a dozen comparisons at 40 to 60 minutes on a phase subset; three whole-scene comparisons at about two and a half hours; three whole-set runs). Counts at unit level alone would cost minutes and would catch every re-render and message regression, but would say nothing about CPU, footprint or long tasks, which are what the ticket asks for. If a comparison reads `same` twice for a milestone whose counted proof holds, it is not run a third time.

### Constraints on every milestone

- **Engine:** never patched (D-1). The scene runs on the stub engine and spends nothing. The one real-engine measurement (M14) runs on the pinned engine against the loopback Messages stand-in, as `e2e:prestart-engine` does.
- **The wire** (`src/shared/ipc/wire.ts`): a change within the major is additive and bumps `WIRE_MINOR`, with `pnpm wire:manifest` regenerating `wire-manifest.json`. mawsd and the app can be different builds, so a writer sends a new optional field only to a peer whose minor knows it, and every reader treats its absence as today's behaviour. M0 to M8 change no wire entry. A milestone that bumps the minor takes the next free number at its merge of master, as the file's own comment describes for a stand-in.
- **Probe and counters:** off unless `MAWS_LOAD_PROBE_DIR` is set, and when off each call site costs one call that returns at once. No probe code runs in a packaged app's default launch.
- **Privacy (DL-12).** No path on anyone's machine, machine name, email or account name in code, fixtures, logs uploaded as artifacts, or this spec.
- **Tokens only; light theme default** for anything drawn (X7). The only new copy is M14's settings row, given in Design §6.
- **Where things run:** class 1a through `scripts/ci-gate.sh . --gates static,unit,probes`; e2e groups and every measurement on the mini through `--runner macos`; one focused test file locally while iterating is fine. Measurement jobs run in the mini's idle half (12 to 24Z).
- **Tracker rows** are cited by date and subject, never by line number: the file moves daily.
- **A value handed to several listeners** (M3) is never mutated by a listener; dev and test builds freeze it.

### Sequencing

Two branches are in flight. #940 (`ux-wave/continued-session`) changes `src/engine-host/fs/`, `src/services/index/`, `src/services/lane-a/`, `src/services/sessions/`, `src/services/spine-root.ts`, the wire's generated files and `test/support/session-host.ts`. #934 (`ux-wave/ssh-add-machine`) changes main's `ssh*`, the machine menu, Settings › Org, and also `src/mawsd/daemon.ts`, `src/mawsd/index.ts`, `src/main/app.ts`, `package.json` and `.github/workflows/gate.yml`.

- **Stage A, now: M0 to M8.** They touch none of #940's files and no wire entry. Against #934 they share three files by one-line additions: `src/mawsd/index.ts` (M0 starts the probe), and `package.json` and `gate.yml` (M1 adds groups to lists). Whoever merges second keeps both lines.
- **M9** shares no source file with either branch but bumps the wire's minor, so it comes after Stage A. It may start before #940 lands; whichever of the two merges second regenerates the manifest.
- **Stage B, after #940 is on master and merged into this branch: M10 to M14.** They change the engine host, the index's emit path and the wire.
- **Landings (DL-7):** 1 is M0 to M2; 2 is M3 to M8; 3 is M9 to M15. Each is a pull request from `ux-wave/perf-under-load` at that point, and the branch continues from the merged master. Landing 1 merges before M3's comparison runs, so that the base of every Stage A comparison carries the probe; until it has, a comparison's base arms hold the outside readings alone.

### Plan of Work

### M0 — The probe: every process can report itself

**At its end:** with `MAWS_LOAD_PROBE_DIR` naming a directory, main, mawsd, the engine host, the pty host and the render host each append a line every 5 s to their own file there, and the renderer exposes its counters to the page; a request file makes a Node-side process write a heap snapshot or a 30 s CPU profile. With the variable unset nothing is written and nothing is exposed.

**Touches:** new `src/shared/perf/load-probe.ts`; one start call in each process entry (`src/main/index.ts`, `src/mawsd/index.ts`, `src/engine-host/index.ts`, `src/pty-host/index.ts`, and the render host's own entry, which the build config names); counter calls at `src/shared/host/socket-port.ts` (`SocketPort.postMessage`, which already has each line's bytes), `src/main/ipc/events.ts` (`toWindows`: messages and events, no bytes, since counting bytes there would serialize twice), `src/services/git/runner.ts`, `src/services/task-board/cli.ts`, `src/services/files/watch.ts` (directories listed), the `ps` sample in `src/engine-host/process-table.ts`, and `src/renderer/src/ipc/client.ts`; the preload, beside `src/preload/process-memory.ts`.

**Interfaces:** exposes `startLoadProbe`, `count`, `collectCounts`, the line shape, the request files and the counter names (Interfaces §A).

**Decisions:** the engine-host entry and `process-table.ts` are touched here by one call each, ahead of Stage B; neither is a file of #940. Daemons inherit the variable from the app that starts them in an e2e launch, as they inherit `MAWS_E2E_ENGINE_BIN`; if a daemon's environment is constructed and drops it, add it to that allowlist. A snapshot or profile is requested by a file and not a signal because the hosts run with `--disable-sigusr1`; the request is looked for on the sample tick, so no watcher is added.

**Does not touch:** any IPC schema, name or wire entry; any behaviour with the variable unset.

**Proves:** a unit test that `count` and `startLoadProbe` do nothing and write nothing with the variable unset; one that a started probe's line carries every field of Interfaces §A; one that a snapshot request produces a `.heapsnapshot` and is removed, and a profile request a `.cpuprofile`. Class 1a green; `e2e:supervisor-daemon` and `e2e:layout` green (the entries were touched).

### M1 — The load scene, its groups, the baseline and the memory attribution

**At its end:** acceptance 1 and 2 hold; the spec carries the baseline's readings in "What is known" in place of the inferred sizes, each conditional milestone's entry reading in Progress, and the attribution of the daemons' memory in Design §5.

**Touches:** `test/support/latency-engine-stub.mjs` and `test/support/latency-engine.ts` (the load mode); new `test/fixtures/load/stream-profile.json`; new `test/support/load-transcript.ts` (the long-transcript generator); new `test/support/load.ts` (the sampler, the summary, the verdict rule, the baseline constants) with its unit tests; new `test/support/heap-summary.ts` and `test/support/profile-summary.ts`; new `e2e/support/load-scene.ts` and `e2e/load.spec.ts`; new `scripts/load-compare.mjs`; `package.json` (the five groups below); `.github/workflows/gate.yml`, `.github/scripts/gate-plan.mjs` with its test, and `scripts/ci-gate.sh` (the peer checks it makes before pushing).

**Interfaces:** consumes M0's probe. Exposes the groups, the scene's switches, `LoadSummary`, `LOAD_BASELINE`, `verdict` and the compare output (Interfaces §B).

**Decisions:**
- The scene, phases, profiles and recorded metrics are Design §1. The spec skips unless `MAWS_LOAD_PERF=1`. It asserts that the scene ran (ten sessions live, the phases completed, no window void) and nothing about a metric's value.
- Five groups, each a package script that sets the switches, as the `daemon-idle-*` groups are: `e2e:load` (the whole scene once), `e2e:load-stress` (the whole scene once at 20 sessions and 10 tabs; run at each landing only, for the slope from 10 to 20), `e2e:load-ab` (base, tested, base over the whole scene), `e2e:load-ab-idle` (the same over setup and the idle phase) and `e2e:load-ab-stream` (over setup and the stream phase). All are on `MEASURED_E2E`, with their minutes on `E2E_MINUTES`.
- The three `-ab` groups need a peer build. Today a group that takes a peer is on `PEER_E2E`, and the plan adds every such group to any run whose wire is a minor from its merge base. A two-hour measurement must never be added to someone's run that way, so the plan gains a second list, `PEER_NAMED_E2E`: a group on it gets the peer build when it is named in `--gates` and is never added by the plan. The exception `--peer-exact` makes for a named `PEER_E2E` group, a peer of the tree's own wire, extends to these: it is the usual case here. A peer without the probe (a base from before Landing 1) is a valid base: the spec reads what is there and marks the rest absent.
- The spawn price list: the scene's teardown runs each spawned command form 20 times under `/usr/bin/time -l` and records user plus system time, so P-spawns can be priced. `sminos` is priced at the cost map's measured 0.135 s, since the fake board is Node.
- Heap and profile summaries are computed by the spec process (self size by node type and by constructor, the top 50; self time by function, the top 50) and only the summaries are kept; snapshots and profiles are deleted before upload.
- The attribution is written into Design §5's "The daemons' memory" as a table: per daemon, resident against used heap against held heap against external, and the top constructors, with a verdict naming which of M13's suspects reach the floor. If the seeded profile reproduces less than half of K2's gap, the spec says so there, and the remaining read (one heap summary of each daemon on a real profile, taken by the owner under the probe, the summary alone leaving the machine) is listed for the owner in the Landing 1 report.

**Does not touch:** product code beyond what M0 added; `PEER_E2E` and `e2e:cross-build`'s behaviour.

**Proves:** acceptance 1 and 2. Unit tests pin `verdict` (win, same, worse, by the rule of Design §1), the summary's arithmetic, and in `gate-plan.test.mjs` that a `PEER_NAMED_E2E` group is given its peer when named and is absent from a run that does not name it.

### M2 — The render-count gate

**At its end:** a unit test, in class 1a, mounts the shell's surfaces over the real stores, streams synthetic batches for three sessions, and fails if any surface commits more often than its recorded ceiling; a second test fails when a renderer file the React Compiler compiled at master stops compiling.

**Touches:** new `test/support/render-count.tsx`; new `src/renderer/src/perf/render-count.test.tsx` (the `renderer-compiled` vitest project, since production runs the compiler); new `test/support/render-budget.ts`; new `src/renderer/src/perf/compiler-coverage.test.ts`.

**Interfaces:** consumes `collectCounts`. Exposes `RENDER_BUDGET` and the three cases (Interfaces §C). M3 to M7 lower its ceilings to their targets.

**Decisions:** surfaces are wrapped in React's `Profiler` and a commit is counted when a surface's subtree rendered. Events come from `test/support/synth-transcript.ts`. The ceilings are the counts read at this milestone's head, so the test passes at master's behaviour and fails on any increase. The targets, which later milestones must reach, are in Interfaces §C. The compiler test compiles every file under `src/renderer/src` with the project's own compiler options and compares the set that bails out with a recorded list; a file on the list that M3 to M7 touch on the streaming path is made to compile, and the rest stay listed.

**Does not touch:** product code.

**Proves:** the gate passes at its own head and fails when a ceiling is lowered by one (shown once, in the milestone's report). P-commits' baseline is the recorded ceilings.

### M3 — One delivery per event; an unshown stream costs a pre-scan

**Expected win:** renderer listener runs per `session.eventBatch` from about 8 to 1; validations from about 8 to 0 for a batch nobody wants and 1 for one somebody wants; the renderer's P-stream down by 1 to 4% of a core [I].

**At its end:** acceptance 4's renderer half holds.

**Touches:** `src/renderer/src/ipc/client.ts`; every `session.eventBatch` subscription site under `src/renderer/src/` (fifteen at the parent pin: `ipc/events.ts`, `app/plugin-toasts.ts`, `engine-surface/`, `tools/maws/ask/connect.ts`, `tools/agents/client.ts`, `transcript/source/ipc.ts`, `composer/`, `side/card/delivered.ts`, `stores/store-diagnostics.ts`); an ESLint rule or a test that refuses a bare `on('session.eventBatch'` outside the client.

**Interfaces:** exposes `onSessionEvents` (Interfaces §D).

**Decisions:** Design §3. The pre-scan reads only `appSessionId` and each event's `kind` from the raw payload, and matching a declared session must give the same answer the listener's own comparison gives today for a remote machine's session (the lift). `store-diagnostics.ts` may keep an undeclared subscription: it is a diagnostics surface, and it is off in the scene.

**Does not touch:** the preload's bridge contract, main, any schema.

**Proves:** acceptance 4 (renderer half) as P-msgs in the stream phase; `RENDER_BUDGET` case B's listener and validation counts at target. Tests pin: an invalid batch reaches no listener; a batch for session X reaches a listener that declared X and not one that declared Y; a kind-declared listener receives a batch holding that kind from any session; two listeners of one event receive the same validated value. Groups: `e2e:transcript`, `e2e:requests`, `e2e:composer`, `e2e:side`, `e2e:to-human`, `e2e:agents`, `e2e:tools`, `e2e:widgets`, `e2e:local-latency-daemon`. Comparison: `e2e:load-ab-stream`.

### M4 — The transcript store notifies by key; what it retains is bounded

**Conditional**, each half on its own reading. The keyed half: the renderer's profile in the stream phase shows the store's selector runs and the commits they cause at the floor. The retention half: P-heap's growth across the stream phase is at the floor.

**Expected win:** selector runs per batch from every transcript subscriber to the key's own; renderer heap growth of roughly 70 to 110 MB per streaming hour [I] bounded; detached transcripts held bounded at 16.

**Touches:** new `src/renderer/src/stores/keyed.ts`; `src/renderer/src/stores/transcript.ts` and its readers (43 files call `useTranscriptStore(`); `src/renderer/src/transcript/model/reduce.ts` (`seen`); `src/renderer/src/transcript/source/older.ts` (`held`); `src/renderer/src/transcript/source/ipc.ts` (the source cache).

**Interfaces:** exposes `createKeyed` and `useTranscriptEntry` (Interfaces §E); M7 consumes `createKeyed`.

**Decisions:** Design §3. The store's own `set({})` on detach, which exists so a selector reading `attached(key)` is asked again, becomes a notification of that key. An evicted key's kept reader state is what `attach` already passes as `restartUi`.

**Does not touch:** the store's public methods or their semantics; the hydration protocol.

**Proves:** tests pin that a write to key A runs no subscriber of key B, that a duplicate delta arriving after its block completed changes no row, that a rebuild from `held` without completed blocks' deltas derives the same rows, and that the seventeenth detached key drops the oldest's events and keeps its reader state. P-heap growth in the stream phase by `e2e:load-ab-stream`. Groups: M3's, plus `e2e:panel`.

### M5 — The streaming row highlights incrementally, off the main thread

**Conditional** on P-jank reaching the floor in the burst, or the renderer's profile of the burst showing tokenization at it.

**Expected win:** a streamed code block tokenized once per line, not once per delta per line; no long task over 50 ms in the 150-line fence burst; the renderer's main-thread CPU while a long answer streams roughly halved from its 10 to 25% [I].

**Touches:** `src/renderer/src/transcript/view/markdown/code-plugin.ts`; a new worker module beside it; `src/main/csp.ts` if the policy does not yet allow a same-origin worker (this is the renderer's first Web Worker); `src/renderer/src/transcript/view/markdown/streaming.ts` and `transcript/view/rows/AssistantText.tsx` for the whole-text passes; `transcript/model/reduce.ts` and `transcript/surface/Rows.tsx` for the open turn's re-render scope.

**Decisions:** Design §3. The worker must also load in the harness build, and in the `renderer-compiled` tests' environment the main-thread fallback may serve. A stream's kept state is dropped when its block completes and its tokens are in the cache.

**Does not touch:** Streamdown's version or its plugin interface; themes; the diff view's highlighting.

**Proves:** acceptance 6. Tests pin: worker tokens equal main-thread tokens over a fixture of ten languages, including a block cut mid-line and a block whose language changes; an extension of a kept stream tokenizes only the lines after the last complete one (counted); the fallback answers when the worker is absent. Groups: `e2e:transcript`, `e2e:requests`, `e2e:to-human`, `e2e:local-latency-daemon`. Comparison: `e2e:load-ab-stream`.

### M6 — Spike: finished markdown parsed once across remounts

**Question:** can a finished block's parse be reused across mounts of `src/renderer/src/transcript/view/markdown/Markdown.tsx` with byte-identical DOM, and does it move P-switch?

**Build:** a prototype, labelled as one, behind a module-level switch that is off by default: a cache keyed by the options in force and the block's text, bounded at 500,000 source characters with no entry over a quarter of it, never holding a live (streaming) text.

**Observe:** the `outerHTML` of every assistant row across the transcript fixtures and a 300-reply synthetic transcript, cached against uncached; P-switch by `e2e:load-ab-stream` with the tab switches between two tabs of 300 replies.

**Promote** if the DOM is identical everywhere and P-switch reads `win`: a following milestone, M6b, hardens it with tests pinning identity and the bound, and is added to Progress. **Discard** if Streamdown offers no seam short of re-implementing its static render, if any row differs, or if P-switch reads `same`: delete the prototype and write the finding here.

### M7 — The quiet shell: the sidebar, hidden surfaces and shared clocks

**Expected win:** sidebar commits per transcript append from one per append to 0; commits behind the board page and in a collapsed panel to 0; with the window hidden, the renderer's CPU during the stream phase near its idle reading; the board page's re-render on an unchanged read gone.

**At its end:** acceptance 5's renderer half holds.

**Touches:** `src/renderer/src/stores/sessions.ts`; `src/renderer/src/sidebar/` (`Sidebar.tsx`, `SessionRow.tsx`); `src/renderer/src/channel/ChannelView.tsx`; new `src/renderer/src/app/shown.tsx`; `src/renderer/src/app/Shell.tsx` and `src/renderer/src/panel/PanelRegion.tsx` (where a surface becomes not shown); `src/renderer/src/transcript/surface/`; `src/renderer/src/tools/code/review/held-diffs.ts`; `src/renderer/src/tools/code/viewer/viewer-store.ts` and `tools/code/files/store.ts` (holds); `src/renderer/src/stores/git.ts` (the cards' read); `src/renderer/src/stores/task-board.ts`; the row timers' users; renderer CSS.

**Interfaces:** consumes `createKeyed` (if M4's keyed half was cut, this milestone adds `keyed.ts` for the sessions store alone). Exposes `useShown` (Interfaces §F); M9 relies on unshown surfaces holding no watch.

**Decisions:** Design §3. `ChannelView` reads the same projection as the sidebar for the session fields it shows, so an append re-projects nothing. A surface returning to shown reads current state once and draws it; it does not replay what it missed. `session.setVisible` keeps reporting as today; `useShown` adds the document's and the covering page's state on the renderer side only.

**Does not touch:** which component is mounted where; the board's 4 s read while its page shows; any service.

**Proves:** acceptance 5 (renderer half); `RENDER_BUDGET` case C and the covered-surface counts at target. Tests pin: an append to a session already first among its siblings changes no list identity; a change of title, pin, archive or project changes it; a hidden transcript surface commits nothing during batches and shows the latest rows on return; an equal board read keeps `board`'s identity. Groups: `e2e:layout`, `e2e:panel`, `e2e:code`, `e2e:scm`, `e2e:settings`, `e2e:transcript`, and the default group (the board's and the shell's walks). Comparison: `e2e:load-ab-stream`.

### M8 — Browser tabs suspend after ten minutes unseen

**Expected win:** Design §7.

**At its end:** acceptance 8 holds.

**Touches:** `src/main/browser/tabs.ts`, `src/main/browser/memory.ts`, `src/main/browser/view.ts`, `src/shared/browser/tab.ts`, and their tests.

**Decisions:** Design §7. The suspension reuses `TabStore.suspend` and the cap's eligibility; the new conditions are hidden-for-the-period and not audible (`webContents.isCurrentlyAudible()`). A test-only override of the period (`MAWS_E2E_BROWSER_IDLE_SUSPEND_MS`, read only under `MAWS_E2E`) lets one e2e case run in seconds.

**Does not touch:** the count cap, the 2 GiB soft cap, how a suspended tab looks, `tabs.json`'s shape.

**Proves:** acceptance 8. Unit tests on an injected clock pin each never-suspended case and the measure from hide time; one `e2e:browser` case scrolls a loopback page, hides it past the override, returns, and reads the same `scrollY` and a working Back. P-mem's tab-renderer sum in the cool phase, by `e2e:load-ab`. Groups: `e2e:browser`, `e2e:browser-cua`, `e2e:browser-comment`, `e2e:browser-chrome`.

### M9 — Git and files follow signals

**Conditional** on P-spawns pricing git at the floor in the idle or stream phase.

**Expected win:** git spawns per minute at the owner's load from 100 to 300 [I] to under a quarter of the baseline's count while shown, and 0 while the window is hidden.

**At its end:** acceptance 5's service half holds.

**Touches:** `src/services/git/` (`watcher.ts`, `service.ts`, `runner.ts`), `src/services/files/` (`ignored.ts`, `watch.ts`), `src/shared/ipc/schema/git.ts`, `src/shared/ipc/wire.ts` with the regenerated manifest, `src/renderer/src/stores/git.ts`.

**Decisions:** Design §4. #908's bound is kept and pinned by its existing tests. The prune a macOS event is checked against is the one the Linux watch tree already receives.

**Does not touch:** `RECHECK_MS`, the watch's debounce, which surfaces hold a watch.

**Proves:** acceptance 5 (service half) as P-spawns. Tests pin: a re-read that finds the same status runs one git command; a differing status runs the full pass; an event under an ignored directory starts no pass on macOS and one with no filename does; `git.diff` with `patch: false` answers the same `files` as with the patch; an older peer is never sent `patch`. Groups: `e2e:code`, `e2e:scm`, `e2e:cross-build`. Comparison: `e2e:load-ab-idle`.

### M10 — The idle heartbeats

**Expected win:** events reaching the renderer with ten idle sessions from about 1.5 per second [I] to at most 0.5; the `ps` sample's CPU from about 1.2% of a core [M on a 935-process machine] to under a quarter of its priced cost.

**At its end:** acceptance 3 holds.

**Touches:** `src/engine-host/process-table.ts`, `session.ts`, `supervision.ts`, `holder/descendants.ts`; `src/main/usage/claude-usage-reader.ts` (conditional).

**Decisions:** Design §5. The 2% rule compares with the last published value, not the last sample, so slow drift is still published once it adds up. A reap or holder check that needs a process's command line, start time or state reads them for its own pids at that moment, never from a stale table.

**Does not touch:** the budget's evaluation, which reads every sample; the reap's rules; what Session info shows beyond V4.

**Proves:** acceptance 3. Tests pin: a sample that moves the tree by under 2% publishes no status and one at 2% does; a status change of any other field publishes at once; the budget's verdict over a sequence of samples is unchanged. Groups: `e2e:supervisor-daemon`, `e2e:daemon-idle`, `e2e:daemon-idle-session-host`, `e2e:available`, `e2e:c12`. Comparison: `e2e:load-ab-idle`.

### M11 — Stream cadence follows what is shown

**Conditional** on the daemons' and main's P-stream for the two unshown streams reaching the floor.

**Expected win:** messages per second per unshown streaming session, at every hop, from about 50 to 60 to about 4 plus one per event that is not deferrable; mawsd's and main's CPU for those streams down with the message count [I].

**At its end:** acceptance 4's hop half holds.

**Touches:** `src/engine-host/session-stream.ts`; wherever the engine host keeps each holder's interest (the shown set rides the same command); `src/shared/ipc/schema/host.ts` and the wire; `src/main/sessions/interest.ts`; mawsd's relay of interest for remote readers.

**Interfaces:** `host.interest`'s `shown` (Interfaces §G).

**Decisions:** Design §5. Main's shown set is `visibleSessions()` while its window is not hidden, and empty while it is. The 250 ms window is a constant beside the existing 16 ms. The existing 500-event and byte bounds on a batch still flush early.

**Does not touch:** which events exist, their ids, seqs or order; the ring; the journal; `session.events`.

**Proves:** acceptance 4 (hop half) as P-msgs. Tests pin: an unshown session's deltas flush at 250 ms; every request, lifecycle and notification kind flushes the pending batch at once and in order; becoming shown flushes at once; a client that sends no `shown` gets 16 ms for all its interest. `e2e:local-latency-daemon`'s delta-to-frame figures for a shown session read `same` or better. Groups: `e2e:local-latency-daemon`, `e2e:transcript`, `e2e:remote`, `e2e:cross-build`, `e2e:desk-web`. Comparison: `e2e:load-ab-stream`.

### M12 — The engine host's per-frame work and the append chain

**Conditional** on the engine host's P-stream, or its event-loop delay p99 in the stream phase, reaching the floor; the journal item on the engine host's profile showing its writes at the floor.

**Expected win:** the engine host's CPU per streamed frame down; `session.changed` per streaming session from one per append to at most one per 2 s.

**Touches:** `src/engine-host/session.ts`, `journal.ts`, `fs/service.ts`, `fs/summarize.ts`; `src/services/index/sessions.ts`.

**Decisions:** Design §5. A trailing emit always fires, so the last append's size and time are never lost. Anything but size and last-record time moving emits at once.

**Does not touch:** the journal's row format; what a summary contains; the documents database.

**Proves:** P-msgs for `session.changed` and `fs.sessionChanged`; the engine host's P-stream. Tests pin: appends in one second yield one summary and one trailing emit carrying the final size; a title change emits at once; rows of one loop turn are on disk before that turn's ack. Groups: `e2e:supervisor-daemon`, `e2e:available`, `e2e:lane-a`, `e2e:layout`, `e2e:cross-build`. Comparison: `e2e:load-ab-stream`.

### M13 — The daemons' memory

**Conditional** per suspect, on M1's attribution.

**Expected win:** whatever the attribution places at the floor; K2's gap is about 780 MB on a real profile [M], of which the seeded profile shows the share that history and load explain.

**Touches:** by suspect: `src/engine-host/session-stream.ts` (the ring), `src/engine-host/process-table.ts` (exited rows), `src/services/sessions/digest.ts` (`seen`), the `git.lsFiles` cache, `src/shared/host/idle-collect.ts` and `src/mawsd/daemon.ts`.

**Decisions:** Design §5. A range the byte cap drops is served from the journal exactly as an exited stream's older ranges are, so `session.events` answers the same events. `src/mawsd/daemon.ts` is also #934's; merge master first.

**Does not touch:** the engine host's whole-history follow, which the long-transcript window's own plan owns; if the attribution names it, that goes to its ticket with the number.

**Proves:** P-mem for mawsd and the engine host at the end of the cool phase, by `e2e:load-ab`; a second attribution showing each taken suspect's share gone. Tests pin: a ring over its byte cap answers an older `afterSeq` from the journal with the same events. Groups: `e2e:supervisor-daemon`, `e2e:daemon-idle`, `e2e:daemon-idle-mawsd`, `e2e:daemon-idle-spine`, `e2e:transcript`.

### M14 — Engine release after idle time

**Expected win:** Design §6.

**At its end:** acceptance 7 holds, and the charter carries the entry.

**Touches:** `src/engine-host/idle-release.ts`, `supervision.ts`; `src/shared/ipc/schema/host.ts` and the wire; `src/shared/settings/defaults.ts` (a new settings version, allotted as X15 describes, with its migration); main's `host.configure` sender; `src/renderer/src/settings-tab/SupervisorSettings.tsx`; `docs/charter.md` (§4.4 and §19); a measured case beside `e2e/prestart-engine.spec.ts`.

**Interfaces:** `engine.idleRelease.minutes` and `host.configure`'s `releaseIdleMs` (Interfaces §H).

**Decisions:** Design §6. A host that receives no `releaseIdleMs` (an older app) keeps today's rule entirely, interest included. `host.interest` keeps flowing: the follow's release, the quiet collection and the inactive sweep still read it. The existing reap (`src/engine-host/holder/reap.ts`) and its re-read of the rule at the moment of signalling are unchanged, so a turn that starts as the clock fires still wins. Before this milestone writes the charter entry, its executor reads the ticket's comment and confirms the entry says what the comment says.

**Does not touch:** the budget; the server role; what a released session looks like; resume.

**Proves:** acceptance 7. Tests pin: on the laptop role a row with interest is due after the idle time; each hard reason and the Keep mark hold it; a server's rows behave as before; a host given no `releaseIdleMs` behaves as before. One `e2e:supervisor-daemon` case with a short idle time: a session in an open tab is released, shows the mark, and resumes on Send. The resume measurement of Design §6, recorded without a bound. P-mem in the cool phase by `e2e:load-ab` (the stubs and their session hosts exit during the scene). Groups: `e2e:supervisor-daemon`, `e2e:available`, `e2e:settings`, `e2e:prestart-engine`, `e2e:cross-build`, `e2e:daemon-idle`.

### M15 — Acceptance

Run the Acceptance section as written at the Landing 3 head: items 3 to 8 by their commands in Concrete Steps, item 9's whole-scene comparison against the master commit the landing merges onto and `e2e:load-stress` once, item 10's whole Mac set. Write the before and after of every primary metric into Outcomes, open the tickets Design §8 names, and remove from "What is known" any inferred size the measurements replaced.

### Concrete Steps

All from the worktree's root.

Class 1a and the pool, at every milestone's head:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:desk-web

A milestone's e2e groups on the mini (its own list in place of these):

    scripts/ci-gate.sh . --gates e2e:transcript,e2e:requests --runner macos

The whole scene once (each of the baseline's three runs, and acceptance 1):

    scripts/ci-gate.sh . --gates e2e:load --runner macos
    gh run download <run id> -n measured-e2e-load
    node scripts/load-compare.mjs test-results/load/summary.json

A milestone's comparison, base against tested against base (the group its entry names; the base is the master commit the branch was last merged with):

    scripts/ci-gate.sh . --gates e2e:load-ab-stream --runner macos --peer-exact <base sha>
    gh run download <run id> -n measured-e2e-load-ab-stream
    node scripts/load-compare.mjs test-results/load/summary.json

Expected, one line per metric and process, and nothing else on a clean run:

    load-compare  base <sha> (A1, A2)  head <sha> (B)  phases stream
    P-stream  renderer       s/min    11.20  11.60   7.90   win
    P-stream  engine-host    s/min     2.10   2.02   2.07   same
    P-msgs    renderer       runs/s    1000      -    130   win  (counted, against LOAD_BASELINE)

`void` in the last column means the window was over the load limit: run it again. `worse` on a primary metric means the milestone does not land as it is. The numbers above show the form, not a prediction.

The render-count gate, locally while iterating (it runs in class 1a's unit job otherwise):

    pnpm exec vitest run --project renderer-compiled src/renderer/src/perf/render-count.test.tsx

A landing:

    scripts/ci-gate.sh . --gates all --runner macos
    scripts/ci-gate.sh . --gates e2e:load-ab,e2e:load-stress --runner macos --peer-exact <the master commit merged onto>

then doperpowers:review-code at xhigh on the landing's range, then the pull request.

### Interfaces and Dependencies

No new library. Shiki, Streamdown, zustand and React's `Profiler` are already in the tree.

**§A. The probe** (`src/shared/perf/load-probe.ts`, M0).

    export type LoadProbeRole = 'main' | 'mawsd' | 'engine-host' | 'pty-host' | 'render-host';
    export type Counters = Record<string, { n: number; bytes: number }>;
    export function startLoadProbe(role: LoadProbeRole): void;        // nothing unless MAWS_LOAD_PROBE_DIR is set
    export function count(name: string, n?: number, bytes?: number): void;
    export function collectCounts(): () => Counters;                  // counts in memory from now; the returned call stops and answers them (unit tests, the renderer)

Environment: `MAWS_LOAD_PROBE_DIR` (an absolute directory; on), `MAWS_LOAD_PROBE_MS` (the period; 5000). Each process appends to `<dir>/<role>-<pid>.jsonl` one line per period:

    { "at": <ms since epoch>, "role": "...", "pid": 0,
      "mem": { "rss": 0, "heapTotal": 0, "heapUsed": 0, "external": 0, "arrayBuffers": 0 },
      "loop": { "p50": 0, "p99": 0, "max": 0 },          // ms over the period, then reset
      "cpu": { "user": 0, "system": 0 },                  // microseconds, cumulative
      "counters": { "<name>": { "n": 0, "bytes": 0 } } }  // cumulative

Request files, looked for on each tick and deleted when served: `<dir>/snapshot-request-<role>` makes that process write `<dir>/<role>-<pid>-<n>.heapsnapshot`; `<dir>/profile-request-<role>` makes it record 30 s of CPU profile into `<dir>/<role>-<pid>-<n>.cpuprofile`. The renderer has no file: under the same switch the preload exposes `window.__maws_loadProbe.counters()`, which answers a `Counters`.

Counter names: `socket.out.<event or command name>` (lines and bytes); `windows.out.<event name>` (messages) and `windows.out.events` (the events inside `session.eventBatch` messages); in the renderer `ipc.in.<event name>` (payloads received), `ipc.validate.<event name>` and `ipc.listener.<event name>`; `spawn.<binary>` (count) and `spawn.<binary>.ms` (wall milliseconds, summed in `n`); `files.list` (directories listed). A counter kept per session appends `#<appSessionId>`.

**§B. The scene** (M1). Groups: `e2e:load`, `e2e:load-stress`, `e2e:load-ab`, `e2e:load-ab-idle`, `e2e:load-ab-stream`. Switches, set by the package scripts: `MAWS_LOAD_PERF=1`; `MAWS_LOAD_PHASES` (a comma list of `floor,idle,stream,cool`; default all); `MAWS_LOAD_SESSIONS` (10); `MAWS_LOAD_TABS` (5). Stub: `MAWS_LATENCY_STUB_LOAD` (the profile file's path; on), `MAWS_LATENCY_STUB_NO_SAMPLES=1`. Gate: `PEER_NAMED_E2E` in `gate.yml`. In `test/support/load.ts`:

    export interface LoadSummary { commit: string; arms: { build: 'base' | 'head'; phases: Record<string, PhaseSummary>; void: string[] }[] }
    export const LOAD_BASELINE: { commit: string; runs: string[]; metrics: Record<string, { median: number; min: number; max: number }> };
    export function verdict(a1: number, a2: number, b: number, better: 'lower' | 'higher'): 'win' | 'same' | 'worse';

Output: `test-results/load/samples.jsonl`, `test-results/load/summary.json`, `test-results/load/heap/*.json`, `test-results/load/profile/*.json`. `scripts/load-compare.mjs <summary.json>` prints the table of Concrete Steps.

**§C. The render budget** (`test/support/render-budget.ts`, M2). Three cases over 100 batches each, with the Sidebar, the tab strip, one pane's transcript of session A, its composer, a channel view, the session cards and the panel mounted:

| Case | What streams | Target |
|---|---|---|
| A | session A, shown | commits in the streaming row's subtree and the follow control only; 0 in the Sidebar, tab strip, composer, channel, cards and panel |
| B | session B, in a background tab | 0 commits in every surface; 0 validations and 0 listener runs; 1 pre-scan per batch |
| C | transcript appends (`session.changed` moving size and last-record time) for a session already first among its siblings | 0 commits in every surface but that session's own row |

A fourth reading, taken in case A with the main region covered by a page: 0 commits in the main region and the panel (M7). `RENDER_BUDGET[case][surface]` holds the current ceiling; a milestone that reaches a target writes the target in.

**§D. Declared interest** (`src/renderer/src/ipc/client.ts`, M3).

    onSessionEvents(
      interest: { appSessionId?: AppSessionId; kinds?: readonly SessionEvent['kind'][] },
      listener: (batch: EventPayload<'session.eventBatch'>, from: { machine: MachineRef }) => void,
    ): () => void;

A listener receives the whole validated batch when its declared session matches (or none is declared) and, where kinds are declared, the batch holds at least one of them. `on(name, listener)` keeps its signature for every other event and shares one validation among its listeners.

**§E. Keyed stores** (`src/renderer/src/stores/keyed.ts`, M4 or M7).

    export function createKeyed<K, V>(): {
      get(key: K): V | undefined; set(key: K, value: V): void; delete(key: K): void;
      subscribe(key: K, listener: () => void): () => void; subscribeAll(listener: () => void): () => void;
    };
    export function useTranscriptEntry<T>(key: string, selector: (entry: TranscriptEntry | undefined) => T): T;   // stores/transcript.ts

**§F. Shown** (`src/renderer/src/app/shown.tsx`, M7). `useShown(): boolean`, with a provider a surface's host sets to false when it covers or collapses what is under it; false whenever `document.hidden`.

**§G. `host.interest`** (M11) gains `shown?: AppSessionId[]`, a subset of `sessions`. Absent means every session of the set is shown.

**§H. Engine release** (M14). Machine setting `engine.idleRelease: { minutes: number | null }`, default `{ minutes: 15 }`, 1 to 1440 or null. `host.configure` gains `releaseIdleMs?: number | null`; absent means today's rule.

**§I. Browser** (M8). `src/shared/browser/tab.ts` gains `BROWSER_IDLE_SUSPEND_MS = 600_000`.

## Outcomes & Retrospective

Pending: written at each landing and closed at M15.
