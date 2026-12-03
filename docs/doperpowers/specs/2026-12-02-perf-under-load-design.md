# Performance under load: MAWS stays light with many sessions live

> **Ticket:** board ticket #951, "Performance under load". Its "What done looks like" is the contract; Acceptance restates it as checks.
>
> **Root:** `docs/charter.md`. D-1 binds (the engine is driven over its wire, never patched). §4.4's session process policy is amended by the owner's ruling recorded on the ticket (DL-8), with the charter entry M14 writes. X1 (the event graph) keeps every event, id and order. X2 (validation on both sides of the IPC) holds: the renderer still validates every event it delivers. X13's ring and replay rules hold.
>
> **Parent pin:** master `175ae9bb6`. Every statement about the code below was read at that commit.
>
> **Branch:** `ux-wave/perf-under-load`, landing in three parts (Sequencing).
>
> **Milestone ids are names, not an order.** Progress and the Plan of Work list milestones in the order they are built.
>
> **Research:** a cost map of MAWS and a survey of T3 Code and Claude Desktop, both of 2026-12-02, written on master `ed0b7a8a8`. They are held with the ticket's session and not in this repository, because they cite paths on a person's machine. Every finding this spec relies on is restated in "What is known", with its kind of evidence.

## Purpose

MAWS supervises many Claude Code sessions at once. On a supervising day the person has about ten sessions live with two or three streaming, about five session tabs open, and the files tree, the editor and diff, the task board, comments and channels and the browser panel open beside them; usually no terminal. Today that load costs several gigabytes of memory and a steady share of a core even when nothing on screen moves: engines that sit idle behind open tabs, browser pages nobody looks at, streams parsed for sessions nobody shows, status heartbeats, polls and re-renders.

After this work the cost follows what the person is using. An idle session, a hidden tab and a closed panel cost close to nothing; a streaming session costs in proportion to what of it is on screen; and the app stays responsive while several sessions stream. Nothing the person relies on is lost: every surface behaves as before, and the changes they can see are listed in "What the person will see change" and shown to the owner before each landing.

How to see it working, in three ways. Counts that do not move between runs (React commits, listener runs, messages per hop, subprocess spawns) are asserted by tests anyone can run. A day's reading on a real profile says where memory goes before and after. And once per landing, one command runs a repeatable load scene on the Mac mini against the commit before and prints CPU, memory and long tasks side by side.

## Progress

- [x] (2026-12-02) The owner's load recorded on the ticket; research done (the cost map and the reference survey).
- [x] (2026-12-02) The owner's rulings on engine release and browser tab suspension recorded on the ticket (its comment of 2026-12-02 03:45Z), each as recommended. This spec takes them from that record (DL-8, DL-9).
- [x] (2026-12-02) The spec written and committed (`7884c8698`).
- [x] (2026-12-02) Two independent reviews of `7884c8698`: a design review and an adversarial buildability review. The UX wave's session triaged both and accepted every finding; this revision carries them (Decision Log, DL-14 onward).
- [x] (2026-12-02) The confirming round on `072af2a01`: both reviewers' remaining items ruled FIX by the UX wave's session; this text carries them (DL-36 onward, and the rows they rewrite).

Landing 1, ahead of #940: the two rulings and the heartbeats.
- [x] (2026-12-01) Execution started: `origin/master` at `a90011e55` merged into the branch (`0925e6508`); master's `WIRE_MINOR` is 72 there. Electron e2e and every measurement run on the Mac mini through the UX wave's session, never on the author's laptop.
- [ ] Outside-only footprint snapshots of the owner's installed build over a working day, by the UX wave's session, now. They are M17's fallback "before"; the values go to the owner only.
- [x] (2026-12-01) M0: the probe: every process can report itself. Reviewed clean after three fix rounds (`e6596c00b`..`48369a88b`); class 1a green. Its Mac groups passed with the probe off at `08f297b1c`, before the review's fixes (`e2e:supervisor-daemon` 30/30, `e2e:layout` 27/27); the revised probe runs them again in Landing 1's whole Mac set.
- [x] (2026-12-02) M17's script, `scripts/load-day.mjs` (`start`, `outside`, `summarize`), reviewed clean after five rounds (`33d311586`..`18d94be84`).
- [ ] M17: the real-day reading, first take (with the owner's OK at that time). It gates nothing: M16 and M14 do not wait for it.
- [x] (2026-12-02) M16: spike: what a release costs in seconds and in re-cached prompt. Reviewed clean (`a98eae9b7`..`0b2959fb9`); measured on the mini (Design §3); the real-profile figure and the owner's cache lifetime were read with the owner's OK and went to the owner only. They go to the owner with V1 before M14 is built.
- [x] (2026-12-02) V1 shown to the owner with M16's costs (the mini's numbers, the real-profile figure, the 1-hour cache) and the refinements; the owner keeps the ruling and the 15 minutes as they are (DL-41). M14 is clear to build.
- [x] (2026-12-02) M8: browser tabs suspend after ten minutes unseen. Reviewed clean after two fix rounds (`5d3383bb5`..`f9c75189a`); its four browser groups run in Landing 1's whole Mac set (the scroll restore on return is first read there).
- [ ] M14: engine release after idle time, with the charter entry. Held out of Landing 1 (DL-43): built and reviewed on `ux-wave/perf-under-load` (`560810da6`..`e77927824`, then its own xhigh panel and fix waves), it lands once a message to a released session resumes it from every source DL-19 names (SSFSKIM/doperpowers#711, then MAWS #974).
- [x] (2026-12-02) M10: the idle heartbeats. Reviewed clean after two fix rounds (`3ddd1f6ef`..`653891a70`); the budget's total follows the 2% rule too (V3), and is published fresh whenever the verdict or the limit would otherwise disagree with it. Its Mac groups run in Landing 1's whole Mac set.
- [x] (2026-12-02) Landing 1's xhigh review panel on `8d69f1b1d`..`7ff9200f6` (30 findings): its fixes and a confirming review's, `7ff9200f6`..`18f919f27`; master `06513cafb` merged in at `89d55b6b4`, class 1a green on that tree.
- [ ] Landing 1 (M0, M17's script, M16, M8, M10): its visible changes shown to the owner, the whole Mac set at `89d55b6b4`, merge.

Landing 2: the instrument's scene and the renderer.
- [ ] M1: the load scene, the counted scene, the baseline on master with the rulings in, Landing 1's before and after, and the diagnostics.
  - [x] (2026-12-02) Built on the Landing 1 branch at `b37dfcdb5` (`ux-wave/perf-under-load-l2`): the scene, the counted scene, the A/B/A, the diagnostics, the comparison's reader and the gate's named-peer path. No reading is taken off the mini; each below is pending with the run that first produces it.
  - [x] (2026-12-02) The counted scene's first readings, which set every `LOAD_COUNT_BUDGET` ceiling M0's counters produce: `e2e:load-counts` green on the mini at `037356305`, after three shake-outs (`b23da9c57`..`037356305`). Eight entries pinned at `037356305`: `h0.unmatched` and `spawn.git.status` at their targets, `status.out.unchanged` (34), the three unshown shares (100) and `files.list` (30) and `spawn.git.other` (17) as ceilings; the H4 entries wait for M3's own counted run, `holds.panel` for M7.
  - [ ] Landing 1's before and after: pending, the first `e2e:load-ab` at M1's head, with `LOAD_HEAD_PRODUCT` set to Landing 1's merge commit `ede53b5b1be93ad62564b37a200962200519f991` (#981) and `--peer-exact 46a5bb3f2f21f6b8651b425a51ae03565688cd39`, master just before Landing 1; into Outcomes.
  - [ ] The baseline (`LOAD_BASELINE`): pending, that run's tested arm and two `e2e:load` runs on master with Landing 1 in.
  - [ ] Entry readings, each pending: M4 (keyed half, `time.store.notify` in `timings`; retention half, `retention`), M7 (`time.sessions.write`), M18 (`switch`), M9 (usage half, `usage`; git and files half, the counted scene's spawns times `prices`), M11 (`cadence`) and M13 (`owners`), from the first `e2e:load-diag` at M1's head; M5b after M5a, from its own `e2e:load-diag`; M12 after #940 is merged in.
- [x] (2026-12-02) M2: the render-count gate. Reviewed clean after two fix rounds (`985180a14`..`5850d1c93`, M2's own commits within it); class 1a green at `bfd5d84ea` (run 46986169166). Unit-only: no Mac group.
  - [x] (2026-12-02) Built at `396216137`: the gate over the whole app with its five cases' ceilings read at `56a7a218c`, and the compiler's coverage at 64 refusing files. What this head commits is in M2's As-built.
  - [x] (2026-12-02) Review round 1 at `5eca9099b`: A's frames replay its status and digest, every case drains a second of the clock and proves its workload, the return from covered and hidden has its own budget, and the coverage parses every file; ceilings re-read at `d6ccb4c76`.
  - [x] (2026-12-02) Review round 2 at `bfd5d84ea`: main journals a batch only as it sends it, and the return is bounded as one catch-up per surface rather than by ceilings; the counts are unchanged.
- [x] (2026-12-02) M3: one delivery per event; an unshown stream costs a pre-scan. Reviewed clean after one fix round (`8df8eddd4`..`5e418fe9a`, then the asks reading held to a full classification); class 1a green at `5e418fe9a` (run 46996405625). Its Mac groups and the counted scene's four H4 readings (pending until read) run in Landing 2's Mac set; that set also checks each group's log for `[ipc] a listener of … failed`, which a listener mutating a frozen value would print.
  - [x] (2026-12-02) Built at `1a4276f38`..`c558df0fe`: the client's one delivery and `onSessionEvents`, every subscription site declaring what it reads, the type and the lint rule that refuse a bare subscription; case B's client readings at their targets (read at `1a4276f38`: 100 pre-scans exactly, no validation, no listener run); the counted scene's H4 readings. What it settled is in M3's As-built.
  - [x] (2026-12-02) Review round 1: e2e launches freeze delivered values in any build but a sampled load scene's; `pty.data`'s bytes shared, not frozen; the H4 readings count each prompt-ask batch's deliveries and arrival against pre-scan, and the counted budget's H4 entries are pending until the scene first reads them.
  - [ ] Class 1a and `e2e:desk-web` at M3's head; M3's Mac groups and `e2e:load-counts` on a macOS lane (M3, Proves), the first reading of the H4 entries in the counted scene.
- [ ] M4: the transcript store notifies by key; what it retains is bounded.
- [ ] M5a: the streaming row highlights incrementally.
- [ ] M5b: highlighting in a worker (conditional).
- [ ] M6: spike: finished markdown parsed once across remounts.
- [ ] M7: the quiet shell: the sidebar, hidden surfaces and shared clocks.
- [ ] M18: the largest part of a tab switch (conditional).
- [ ] Landing 2: its visible changes shown to the owner, the sampled comparison, the xhigh review panel, the whole Mac set, merge.

Landing 3: the services and the daemons.
- [ ] M9: git, files and the usage reader follow signals.
- [ ] M11: stream cadence follows what is shown.
- [ ] M13: the daemons' memory.
- [ ] #940 (`ux-wave/continued-session`) on master, and master merged into this branch. Only M12 waits for this line.
- [ ] M12: the engine host's per-frame work, the append chain and the follow.
- [ ] M15: acceptance, with the real-day reading's second take.
- [ ] Landing 3: its visible changes shown to the owner, the sampled comparison, the xhigh review panel, the whole Mac set, merge.

## Terms

- **Live session:** a session whose engine process is running. **Streaming:** its engine is emitting a turn's output. **Idle:** live, with no turn, no background task or workflow, no pending request, no queued message and no held peer message (`src/engine-host/budget.ts` `isIdleRow`).
- **Engine:** the `claude` process of one session, with its MCP server children: a process tree of 270 to 420 MB when idle (charter §4.1's measurement).
- **Engine host:** the process that owns every engine on the machine (`src/engine-host/`). **mawsd:** the machine daemon that starts the engine host and the pty host and carries their traffic (`src/mawsd/`). **Spine:** the session index, git, files and board services that run inside mawsd (`src/services/`). **Main:** Electron's main process (`src/main/`). **Renderer:** the app window's page (`src/renderer/`).
- **Shown:** a session is shown when some client draws its live stream right now: the session of a pane's active tab in a window that is not hidden, a side thread drawn beside it, or a remote reader subscribed to it. The renderer reports it to main with `attention.onScreen` (M14), beside the attended set; `session.setVisible` (`src/shared/spine/view.ts` `visibleSessions`) is focus-gated, so what it reports is the attended set, not the shown one. **Unshown:** live but not shown: a session in a background tab, or with no tab. **Attended:** shown in the window that has the keyboard focus.
- **Interest:** the sessions the app holds open, sent to the engine host as `host.interest` (`src/main/sessions/interest.ts`): every session in a tab strip plus the shown ones.
- **Hops.** A streamed event crosses five links, and they are not alike. H0 is the engine's frames into the engine host through the session host: one frame per engine frame, never batched. H1 (engine host to mawsd), H2 (mawsd to main) and H3 (main to each window) carry `session.eventBatch` messages, which is where batching applies. H4 is the renderer's intake: the payload received, its pre-scan, its validation and its listeners.
- **Footprint:** a process's physical memory as macOS accounts it, read as `e2e:daemon-idle` reads it (`test/support/daemon-idle.ts` `readFootprints`).
- **Measured lane:** the Mac mini's exclusive runner, where a group on `MEASURED_E2E` in `.github/workflows/gate.yml` runs alone after the desktop has settled. It is reached only through `scripts/ci-gate.sh`. **The pool:** the Linux runners class 1a and the `LINUX_E2E` groups run on.
- **Peer build:** a second checkout the gate builds beside the tested one in the same job (`MAWS_E2E_PEER_ROOT`; `scripts/ci-gate.sh --peer-exact <sha>`; `scripts/ci-gate-peer.mjs`; `.github/scripts/gate-peer.sh`), which `e2e/support/launch.ts` `launchMaws({ root })` runs in the tested build's place. `e2e:cross-build` uses it today. A peer must be an ancestor of master.
- **Stub engine:** `test/support/latency-engine-stub.mjs`, a real process under a real session host that speaks the engine's wire and answers controls itself, selected with `MAWS_E2E_ENGINE_BIN`. It calls no API.
- **Counted metric:** a number of things that happened (messages, bytes, listener runs, React commits, subprocess spawns, timers alive, views loaded). It does not depend on how fast the machine is. **Sampled metric:** CPU time, footprint, heap, frame time, event-loop delay. It moves with the machine.
- **A/B/A:** one job runs the scene on the base build, the tested build, and the base build again.

## What is known

Evidence kinds: **[M]** measured, with where; **[F]** read in the code at the parent pin; **[I]** inferred from the code, an order of magnitude at best. Nothing below has been measured under this load: no instrument has ever run MAWS with many sessions open, and nothing samples main or the app window's renderer over time. M17's real-day reading and M1's scene replace the inferred sizes with readings, and most milestones open with an entry check (DL-3).

| # | Cost | Scales with | Expected size at the owner's load | Evidence |
|---|---|---|---|---|
| K1 | Engine process trees. The memory budget is 25% of RAM and rarely binds at ten sessions; the idle release skips every session that has a tab (`src/engine-host/idle-release.ts`, `src/main/sessions/interest.ts`). | live session | 2.7 to 4.2 GB idle | [M] 2026-09-28, charter §4.1; [F] the policy |
| K2 | The daemons on a real profile: mawsd 411 MB and the engine host 433 MB with the app quit and one idle session, against 29 to 39 MB and 60 to 66 MB on a scratch profile. Not attributed. | history, then load | about 780 MB | [M] the tracker's row of 2026-11-12 on P5's acceptance 14 |
| K3 | Browser tab renderers. A hidden tab keeps its page and process; only closing, the cap of 12 loaded tabs or the 2 GiB soft cap unloads one (`src/main/browser/tabs.ts`, `memory.ts`). | loaded tab | 0.6 to 1.4 GB | [M] 114.5 MB for a toy page; [I] count |
| K4 | Renderer retention: a transcript's entry is kept after its tab closes; `seen` in `src/renderer/src/transcript/model/reduce.ts` holds every applied event id, deltas included; `HistoryPager.held` in `src/renderer/src/transcript/source/older.ts` holds every delivered event of a long transcript; the sessions store holds every indexed session and copies its Map per write. | sessions opened, deltas | 100 to 600 MB over a day | [F] mechanism; [I] size |
| K5 | Git and files of the shown checkout: a pass is 4 `git` spawns; a root unread for 5 s is read again (ticket #908's guard against dropped FSEvents); on macOS the recursive watch has no prune, so ignored paths trigger passes; the session cards read a full patch and keep only the file counts; Review re-reads and re-highlights behind a collapsed panel; mawsd lists every held directory every 2 s, including the parent of every file tab of every session. | mounted surface | 100 to 300 spawns/min | [F] mechanism; [I] size |
| K6 | The shown streaming row: the highlight cache in `src/renderer/src/transcript/view/markdown/code-plugin.ts` is keyed by the whole code string, so each delta inside a fence re-tokenizes the whole block on the main thread; three whole-text passes per batch; every mounted assistant row of the open turn re-renders per batch. | shown stream × delta × length | 10 to 25% of a core while a long answer streams; long tasks past about 100 lines of code | [F] mechanism; [I] size |
| K7 | Fan-out with no filter: every session's batch (one every 16 ms while it streams) crosses H1 to H3 and is sent to every window; in the renderer each `client.on` registers its own bridge listener, so about 8 listeners each take their own copy and zod parse of every batch of every session (`src/preload/bridge.ts`, `src/renderer/src/ipc/client.ts`, `src/main/ipc/events.ts`). | streaming session × listeners | at burst rate, 50 to 150 messages/s and about 1,000 listener runs/s | [F] mechanism; [I] size |
| K8 | Idle heartbeats: each live session's full status is re-published every 10 s because the memory sample is part of it (`src/engine-host/process-table.ts`, `session.ts`); the engine asks for the composer's text every 30 s per session; a machine-wide `ps` with command lines runs every 10 s. | live session | about 1.5 messages/s with nothing happening; `ps` about 1.2% of a core on a machine with 935 processes | [F]; [M] the `ps` cost and the 30 s period |
| K9 | The task board: a `sminos` read (a Python start, at least 0.135 s of CPU) every 4 s while the board page shows, and every 30 s always. | fixed | 3 to 8% of a core while the board shows | [F]; [M] per spawn; [I] total |
| K10 | The engine host's loop: two synchronous writes, a full status build and three zod parses per inbound frame; a 35 KB catalogue clone per `system` frame; each transcript append re-summarizes the file, writes the index and emits `session.changed`, which makes the renderer copy the records Map and recompute the sidebar over every record. | streamed frame | low steady CPU; loop stalls of 87 to 218 ms | [F]; [M] the stalls |
| K11 | The engine host's follow of a session holds its whole history in heap (0.25 to 1 MB per MB of JSONL) and is released only two minutes after the session leaves interest. A tabbed session never leaves interest, so its follow outlives its engine once the engine is released. | tabbed session × transcript size | 84 to 170 MB for transcripts of 119 to 625 MB | [M] the long-transcript window's plan; [F] the lifetime |

Stream rates, which the scene's profiles are built from [M, the cost map's reading of real journals and of the probe fixtures]: over real days a streaming session produces a median of 1 stream event per active second (p99 20, maximum 102); `ping` is 66% of those rows and `input_json_delta` 76% of content deltas. While text streams flat out, the fixtures run about 49 content deltas per second.

Already cheap, and kept as it is [F]: a hidden session tab is unmounted; the transcript is virtualized; tab labels, sidebar rows and cards read per-session selectors; git and files watches follow mounted surfaces, not sessions; terminals batch output and hold a WebGL context only while visible.

What the references do, where it shaped this design: Claude Desktop flushes a session's stream every 16 ms when it is on screen and every 250 ms when it is not, highlights code with per-stream grammar state, keeps one store per session, and reaps an idle engine after 15 minutes only when nobody attends it. T3 Code releases an engine two minutes after its last turn whether or not its thread is open, has every list read a projection that ignores streaming-only fields, and gates on React commit counts because "counts barely move between runs".

## Design

### 1. A lean instrument

Three kinds of evidence, each for what it is good at (DL-1, DL-2).

**Deterministic counts are the proof of every milestone.** React commits per surface, listener runs and validations per batch, messages per hop, subprocess spawns by command form, timers alive, views loaded. They do not depend on how fast the machine is, so they are asserted exactly: in unit tests on the pool, and in a short counted scene on a macOS lane (a hosted macOS runner or the mini's ordinary lane). The counted scene never runs on Linux, where the watch tree prunes and a hidden window behaves differently, so its git and hidden-window counts would be another product's. Neither takes measured-lane time. An exact zero is asserted only of a count.

**Memory is read on a real day, and explained by targeted diagnostics.** A scratch profile cannot show what history does to the daemons (K2), what a person's plugins and MCP servers do to an engine tree, or what real pages do to a browser tab. M17 reads a working day on the owner's real profile through the probe, with their OK at that time, and takes away summaries only. Where a number needs explaining, M1's diagnostics attribute it by owner.

**Sampled CPU and footprint are compared on the mini once per landing**, as an A/B/A of the load scene against the master commit the landing merges onto, on a scene whose validity is checked on every arm, with a stop rule that knows its own noise. A short measured run is added only where a conditional milestone's entry check needs one.

**The probe (M0)** lets every MAWS process report its own memory, event-loop delay, counters and attributed timings to a file. It is switched on by an environment variable in a test launch, or by a switch file with an expiry on a real profile, and it adds no IPC name and no wire entry (DL-5): a measurement that changed the wire would perturb the thing it measures and collide with every branch that touches the wire.

**The scene (M1)** builds the owner's load on the stub engine and has two forms from one file, `e2e/load.spec.ts`: the counted scene (a few minutes, asserting counts) and the measured scene (about 28 minutes, recording sampled metrics). It seeds and drives:

- a scratch profile at the owner's history scale: `test/support/spine-fixture.ts` `writeSpineFixture` at 5,000 sessions and 50 projects, because the sidebar's cost exists only at that scale;
- two long transcripts, 100 MB and 300 MB of JSONL from a new generator, which two of the ten sessions resume from, so the engine host's follow and the renderer's history pager are in play;
- as the project's folder, a linked git worktree of this repository made by the job (about 14,000 tracked files, `node_modules` present, a few uncommitted edits), so the git watch, the common `.git` watch and Review have real work;
- ten sessions on the stub engine, five of them in tabs;
- the panel with the Files tree (three directories expanded), two file tabs (one a file a streaming session keeps rewriting), Review, and one side thread opened from a comment;
- the offline board (`MAWS_SMINOS_CLI` set to `test/support/fake-sminos-board.mjs`, 50 tasks, its stamp moved every 60 s);
- the static channel fixture (`MAWS_E2E_CHANNEL`), which needs the harness build;
- six browser pages from `e2e/support/browser-server.ts`: one placed and five hidden (a static page, a 10 Hz timer, a WebSocket ping every second, a `requestAnimationFrame` loop, a heavy DOM);
- no terminal.

The measured scene runs in the foreground (`MAWS_E2E_FOREGROUND=1`: a covered window throttles and reports no frames) at 1728×1080. Its windows, each labelled in the output:

| Window | Length | What happens |
|---|---|---|
| `floor` | 3 min | the app open, no session, panels closed |
| `settle` | 2 min after setup | the load above built, nothing streaming |
| `idle` | 4 min | ten live, nothing streaming |
| `idle.panel-hidden` | 1 min | the same with the panel hidden |
| `stream` | 6 min | three sessions stream `realistic`: one shown, one in a background tab, one with no tab; a tab switch every 60 s |
| `stream.burst` | 1 min | the shown session streams `burst` |
| `stream.board` | 2 min | the same three, with the board page open |
| `stream.window-hidden` | 1 min | the same three, with the window hidden |
| `cool` | 5 min | nothing streaming |

A forced renderer GC and a heap reading mark every window's edge. The counted scene runs `settle`, one minute each of `idle`, `idle.panel-hidden`, `stream`, `stream.burst`, `stream.board` and `stream.window-hidden`, and reads counters only.

**Every arm proves it ran the workload** before any of its numbers count. These are validity checks, not performance bounds, and an arm that fails one is void:

- each streaming session's stub emitted the profile's frame mix (its counts by frame kind within 5% of the profile's) and completed every directive it was given;
- each live session's stub asked `ui_prompt_read` every 30 s and was answered each time;
- each streaming session's transcript file grew, and the index's record of it reached the size the stub wrote;
- the shown session was shown throughout `stream` but for the planned switches, and the two unshown sessions were never shown;
- the surfaces were loaded: three expanded directories and two file tabs, Review with a non-empty diff, the side thread with its comment, the channel with rows, the board with 50 tasks, six browser tabs loaded at setup with one placed;
- the burst painted: the fence's last line is in the shown transcript's DOM when `stream.burst` ends.

**The profiles** live in `test/fixtures/load/stream-profile.json` as rates, mixes and sizes only; no content is copied from anyone's sessions, and text is synthetic.

- `realistic` is drawn from the journal statistics above: per active second a number of stream rows with median 1, p99 20 and maximum 102; 66% of rows `ping`; of content deltas 76% `input_json_delta` and the rest text and thinking (a `thinking_tokens` system frame with each thinking delta); a tool result of 4 KB after each tool input, a file written into the folder with it, and a 1 MB base64 image at the rate M17 reads on a real day (one per 20 tool results until then). M17's counters correct these rates if the real day differs.
- `burst` is the flat-out rate: 49 text deltas per second of markdown carrying one 150-line code fence.

**What the measured scene records.** Every 5 s, for every process of the tree: footprint, CPU time and wakeups through `test/support/daemon-idle.ts`'s readers, with the app's own processes labelled from `app.getAppMetrics()` and the detached ones from the process table by argv0. Stub engines are recorded and kept out of MAWS's sum; browser tab renderers are summed apart. From each process's probe: heap, event-loop delay, counters and attributed timings. From the renderer: heap after GC at window edges, long tasks throughout, frame intervals in `stream.burst` and 10 s of `stream` only (the frame loop's own cost would spoil an idle window), and tab-switch click-to-paint. The machine's load is its own series, sampled every 30 s for the whole run, and a window is void when the series passes the measured lane's limit inside it.

**The primary metrics:**

| Id | Metric | Kind | Where it is proven |
|---|---|---|---|
| P-commits | React commits per surface per 100 batches | counted | M2's gate, in class 1a |
| P-msgs | at H0, frames per second per session; at H1 to H3, `session.eventBatch` messages per second per session (bytes at H1 and H2 only: main counts messages and events, not bytes); at H4, payloads, pre-scans, validations and listener runs | counted | the counted scene |
| P-spawns | subprocess spawns per minute by binary and, for git, by command form; directories listed per minute by the files watch | counted | the counted scene |
| P-idle | CPU seconds per minute in `idle` and `cool`, per process and summed | sampled | the landing comparison |
| P-stream | CPU seconds per minute in `stream`, per process and summed | sampled | the landing comparison |
| P-mem | footprint at the end of `cool`, per process and summed; tab renderers apart | sampled | the landing comparison; M17 for the real profile |
| P-heap | the renderer's heap after GC at the end of `cool` | sampled | the landing comparison |
| P-jank | renderer long tasks (count and total ms) in `stream`; frame p95 in `stream.burst` | sampled | the landing comparison |
| P-switch | tab-switch click-to-paint, median | sampled | the landing comparison |

**The baseline** is taken on master with Landing 1 in, since the rulings need no measurement to justify them and everything after is compared with what the person will then be running. It is three readings of the whole measured scene: the tested arm of Landing 1's own comparison and two single runs. Each metric's median, minimum and maximum are kept as a dated constant with the run ids and the workload variant (sessions, tabs, profile version, build variant) in `test/support/load.ts`. A metric no head produces yet (a counter a later milestone adds, a reading that waits for #940) is recorded as pending with no value, never as zero, and the first head that produces it records it with that head's commit.

**Landing 1's own before and after is retrospective.** Landing 1 merges on its milestones' unit and e2e checks, the whole Mac set and the review panel; no sampled reading of it exists before the merge, because the scene does not. Its comparison is the first M1 runs, and it pins the two product revisions apart from the driver: the base arm is the master commit before Landing 1, the tested arm's product is Landing 1's merge commit exactly, and the scene that drives both is M1's. The tested arm runs a build of Landing 1's merge commit itself, made apart from the driver's checkout as the gate makes a peer, and the spec refuses the comparison unless that build's checkout is exactly the pinned commit; so the driver's own `src/` (M1 adds a test-only line to it) and any later master merge into M1's branch do not reach the product measured. The base has no probe, so its arms carry the outside readings alone (footprint, CPU, wakeups, the process tree), which is what engine release and tab suspension move.

**The stop rule for a sampled comparison (DL-2).** For each metric in each labelled window, the tolerance is the greatest of three things: the baseline's spread for that metric, the gap between the job's own two base arms, and a floor below which the instrument cannot tell (0.3 CPU seconds per minute, 5 MiB, 2 ms of frame p95, 50 ms of long-task total, 20 ms of tab switch).

- `win`: the tested arm is better than both base arms, and better than their mean by more than the tolerance.
- `flagged`: worse than both base arms, and worse than their mean by more than the tolerance. A flag is not yet a regression. Only the flagged window is run again (`e2e:load-ab-idle` or `e2e:load-ab-stream`), unless its reading depends on what ran before it: a flag in `cool`, or on a metric read at the scene's end (P-mem, P-heap), repeats the whole scene (`e2e:load-ab`). Flagged again, it is a **confirmed regression**; if not, it is recorded as **inconclusive** and the landing proceeds.
- A confirmed regression before a merge (Landings 2 and 3) stops the landing until it is fixed or the milestone that caused it is taken out of the landing. One found after the merge (Landing 1's retrospective comparison) is answered by a revert of the offending milestone when the counts or a bisect of the landing's milestones place it on one that is not a ruling (M10), and by a P1 fix-forward ticket when it lies in M8 or M14, which the owner ruled and which stay in, or when it cannot be placed on one milestone.
- `same`: anything else.
- `void`: an arm failed a validity check, or the load series passed the limit in the window. A void window is run again and says nothing meanwhile.

`scripts/load-compare.mjs` prints these and exits 0 whatever they are, because a sampled bound tight enough to mean something would flake on a shared machine; the landing's reviewer reads them. What fails a commit automatically is a count: M2's gate and the counted scene (DL-4).

**Diagnostics** (`e2e:load-diag`, M1) are replays outside every compared window, because attributing a cost perturbs it. Each conditional milestone's entry check reads one of them (§2):

- *cadence:* three times over, 60 s with the shown session streaming alone, then 60 s with the two unshown sessions streaming as well; the difference in CPU seconds per minute, per process, is what two unshown streams cost, and the three repeats give its spread;
- *attributed timings:* the probe's named timers (milliseconds per second of wall time spent in a named piece of synchronous work; a timer around awaited I/O would count the wait, so none is) during three replays of `stream` and of `stream.burst`;
- *usage:* three times over, two idle minutes with main's usage reader polling and two with its poll switched off by a test-only switch; the difference in main's CPU seconds per minute is what the poll costs;
- *appends:* three times over, a minute of `stream` with the stubs appending to their transcripts and a minute without; the difference in the engine host's and mawsd's CPU seconds per minute is what the summary and index chain costs;
- *retention:* five minutes of deltas at burst rate into the shown session, played as fifteen 20 s burst turns so each heap reading pairs with a drained, delivered count (what a day accumulates is what completed turns retain; a live row's hold is transient and is not M4's to bound), then forty sessions opened and closed in tabs, with the renderer's heap after GC read every thousand deltas and every ten sessions, giving retained bytes per delta and per session;
- *owners:* each daemon's heap by owner, either as the retained size of a fixed list of owning objects computed from a heap snapshot's dominator tree, or, where an owner is not one object, as the heap after GC before and after releasing that owner through its ordinary product path (closing a tab, archiving a session, letting a follow's grace run out);
- *switch:* the parts of a tab switch, timed apart over twenty switches: the `session.events` round trip, validation and copy, reduce and derive, markdown parse, measurement and layout, the composer's remount, query refetches;
- *prices:* each spawned command form run 20 times under `/usr/bin/time -l`, user plus system time. `sminos` is priced at the cost map's measured 0.135 s, since the fake board is Node.

Summaries only leave a diagnostic: names of constructors and functions with sizes and times, never strings, paths or contents (DL-12).

**What the mini cannot measure, and what does instead.** The real engine's tree under a person's plugins and MCP servers, hidden browser tabs on real pages, and the daemons on a real profile are M17's. How long a real engine takes to resume is M16's.

### 2. The entry check

Most costs in "What is known" are inferences. So every milestone marked **conditional** opens with a reading that attributes the cost it attacks, and is built only if that reading reaches the floor. Each names its reading, its unit, its window and where its spread comes from:

| Milestone | Reading | Unit, window | Spread from |
|---|---|---|---|
| M4, keyed half | attributed timing `time.store.notify` | ms per second, replay of `stream` | three replays |
| M4, retention half | retained bytes per delta and per closed session from the *retention* replay, times a fixed day taken from the owner's stated load: the `realistic` profile's content deltas for three sessions over eight hours, and forty sessions opened and closed. M17's counts are a cross-check when present, never an input | MiB per day | the retention replay run twice |
| M5b | long tasks over 50 ms, and `time.highlight`, after M5a | count and ms per second, replay of `stream.burst` | three replays |
| M7, sessions store half | `time.sessions.write` | ms per second, replay of `stream` | three replays |
| M18 | the largest part of the *switch* diagnostic | ms per switch | twenty switches |
| M9, git and files | spawns by command form in the counted scene (a macOS lane), times the price list from the mini's diagnostics | CPU seconds per minute, `idle` and `stream` | the price list's 20 runs |
| M9, usage reader | the *usage* contrast | CPU seconds per minute of main | its three repeats |
| M11 | the *cadence* contrast | CPU seconds per minute per process | its three repeats |
| M12 | `time.journal.write`, `time.status.sign`, `time.catalogue.clone`; the *appends* contrast for the summary and index chain; the engine host's loop delay p99; follows in the *owners* diagnostic | ms per second, CPU seconds per minute, ms and MiB, replay of `stream`, read after #940 is merged | three replays |
| M13 | the *owners* diagnostic, and M17's reading of the real profile | MiB per owner | two diagnostic runs |

The floor: 1% of one core (10 ms per second, or 0.6 CPU seconds per minute) in one process; or 30 MiB; or a renderer long task over 50 ms it would remove, or an event-loop delay p99 over 50 ms in a daemon; and in each case more than twice the reading's spread. A milestone under the floor is cut: Progress records the reading and the cut, and its text stays as the design that was weighed. A milestone not marked conditional is built whatever the reading, because the owner ruled it (M8, M14), because it is the instrument (M0, M1, M2, M16, M17), or because its mechanism is a verified fact whose fix is small and whose proof is a count (M3, M5a, M7's other halves, M10).

### 3. Engine release after idle time (M14; the owner's ruling as the ticket records it, DL-8)

**The ruling.** An idle session's engine is released after a configurable idle time, 15 minutes by default, whether or not its tab is open. A session holding a running turn, background tasks or workflows, a pending request, queued messages or a held peer message is never released. A released session keeps its row and its transcript and resumes on Send.

**What exists.** The engine host already runs a clocked idle release (`src/engine-host/idle-release.ts`) while the app is connected (`RELEASE_WHILE_CONNECTED` in `supervision.ts`), but a row any client holds interest in is never due, so on a laptop only sessions with no tab are released, after the supervisor's own exit time (`supervisor.idleExitMinutes`, 10 minutes). Charter §4.4 describes that clock only while no app is connected; P5 (O2 M2) extended it to sessions with no tab while the app is open, and the charter entry below brings the text up to both.

**What changes, on the laptop role only.** A server's 24 hours and its use of interest are unchanged, and so is the memory budget.

- *Interest no longer holds a row.* A row's clock starts at the latest of: the row becoming idle by state, its Keep mark clearing, and the release's activation. Call that moment `idleSince`.
- *The attended session is deferred, not restarted (the UX wave's refinement, DL-16).* A session shown in the focused window is never released while it stays so, and attention does not move `idleSince`. When it stops being attended it is due at the later of two moments: `idleSince` plus the idle time, and the end of attention plus a grace of two minutes. So a session the person read for an hour after its last turn is released two minutes after they look away, and one they glanced at is released when its own fifteen minutes are up. The person never watches the session in front of them stop, and looking at a session does not buy it another fifteen minutes. When the app is not focused nothing is attended.
- *One clock (the UX wave's call, DL-17).* The idle time is `supervisor.idleExitMinutes`, the setting that exists, for tabbed and untabbed sessions alike and for the supervisor's own exit. Its default becomes 15. The settings migration turns a stored 10, the old default, into 15 and keeps any other stored value, so a value the person chose carries over; a person who had deliberately chosen 10 gets 15, which the migration cannot tell apart. No new setting and no new `host.configure` field.
- *Typing resumes (DL-18).* The first keystroke in a released session's composer acquires the session, once per release, as the charter's §4.4 already says ("typing and Send resume it transparently"). By the time the person sends, the engine is starting or ready. A refusal of that acquisition is not shown at the keystroke: Send reports it as it does today. If the person types and does not send, the resumed session is idle from the moment it is ready, and the same rule releases it.
- *Never released, as today:* the hard reasons of `src/engine-host/budget.ts` `hardReasons`, the Keep mark, and a session connected to an MCP server the person listed as stateful (`engine.statefulMcpServers`). The last matters more now: release used to reach only sessions the person had closed, and now reaches sessions they keep open, so a server that holds state in memory (a browser driver, a notebook kernel) loses it unless it is listed. The row for that list is revealed today only when the memory budget is on; it is shown whenever the budget or the idle release is on.
- *A message to a released session resumes it and is delivered once (DL-19).* That holds for each source that can address a session nobody is typing into: a peer's message, a wake from `sminos`, the board's waker (`src/services/task-board/waker.ts`), and a channel mention. Each gets a test. Where a source today drops its message or leaves it waiting unseen for a session the budget released, this milestone makes it resume the session.
- *How the host learns who is attended.* `host.interest` gains two optional lists, `shown` and `attended`, each a subset of `sessions`. Main fills both from the renderer's `attention.onScreen` (`shown` while its window is not hidden, `attended` while it has focus), since `visibleSessions()` is already focus-gated. No remote reader reports whether its page is visible, so mawsd lists a session a remote reader has open as both shown and attended: today's hold. An engine host below the minor that knows the lists is sent neither. A client that sends no `attended` (an older app) keeps today's rule for its whole interest: nothing it holds is released.

**The settings row** (`supervisor.idleExit` in `src/renderer/src/settings-tab/rows.ts`, drawn by `SupervisorSettings.tsx`) keeps its field and gains this copy. Label: "Stop idle sessions after". Note, with minutes set: "A session with nothing running is stopped after this long, whether or not its tab is open, and resumes when you type or send. The session you are looking at is not stopped. Sessions with a turn, background work, a pending request, queued messages or a stateful MCP server are never stopped. The background service exits this long after its last session." Note, with none: "Idle sessions are never stopped, and the background service keeps running."

**Expected.** 270 to 420 MB back per idle session, fifteen minutes after it went idle or two minutes after the person stopped attending it, whichever is later. At the owner's load, with about seven of ten sessions idle and at most one of those attended, that is six or seven trees: 1.6 to 2.9 GB.

**What a release costs, measured before M14 is built (M16).** Two numbers the ruling was made without. The first is how long the first reply takes on a released session: the pinned engine's resume at transcripts of 1 MB and 100 MB on the mini, and at least one figure from a real profile, because a person's plugins and MCP servers set the cold start. That figure does not wait for M17: it is the time from spawn to the engine's `initialize` row of past resumed launches, read without writing anything from the owner's existing engine-host journals as the cost map read them, or one deliberate resume of a long session, timed. The journals record no ready (the session is ready only after the surface attach, the gateway check, the grants and the queue's recovery), so that time is a lower bound on launch to ready, and a launch whose `init_failed` follows its `initialize` is no start (`scripts/resume-times.mjs`, the Landing 1 panel's scalpel-4#9). M17's real-day resumes join it when they exist and are marked unavailable until then. The second is what a resume re-sends: on the loopback Messages stand-in, with two stdio MCP servers configured because the order of a tool list is the likeliest thing to break a prefix, the request prefix (system prompt, tools and history) before release against after resume, and the cache lifetime the engine's requests name. If the prefix is byte-identical and the lifetime is longer than the idle time, a release costs nothing in tokens; if the lifetime is shorter than the idle time, the cache has lapsed before the release and the release adds nothing; otherwise a release costs one re-write of the prefix, whose size is reported. Both numbers go to the owner with V1 before M14 is built: an approval given before a cost was known does not settle the question once it is.

*Measured (M16, 2026-12-02; `e2e:prestart-engine` on the mini at `9084e6904`, engine 2.1.309, load 3.9, the loopback stand-in on the gateway route).* Send to the reply's first row, median of five resumes: 675 ms at 1 MB (657 to 690), 737 ms at 100 MB (699 to 769); spawn to the engine's `initialize` 442 and 501 ms, a lower bound on launch to ready, which no journal row marks. The request prefix after the resume was byte-identical to the one before the release in 10 of 10 resumes and in both live controls, with every cache marker at 5 minutes. The resumed request's own cache markers matched the live control's follow-up in all 10 resumes at both sizes: three, each 5 minutes, on `system[1]`, `system[2]` and `content[1]` of one message, `messages[234]` in the control's follow-up and two messages later for each turn the shared transcript had grown since (`messages[236]` to `[244]` in resumes 1 to 5), the same place relative to the turn (that run's `release-cost.json`: each run's `markers.after` against its size's `control.markers.after`). So the resume kept every lookup boundary the live follow-up kept, which equal content alone would not show. The two stdio servers connected on every resume, but on this engine their tools are deferred behind the engine's placeholder and are not in the cached prefix, so the tool-order hypothesis was not exercised. So a release adds no cache write: the resumed request repeats its prefix, and reads the cache while the cache lives; a release comes no sooner than `idleSince` plus the idle time, by when a 5-minute cache has lapsed whether or not the session was released, and a longer-lived cache is read rather than rewritten (that a 1-hour route places its markers as this route does is inferred, not measured). A clean profile's resume is under a second; a person's plugins, MCP servers and hooks set the real cold start, and that figure went to the owner with V1 (it is the owner's to publish). The keystroke's acquisition (DL-18) hides that wait while the person types, which the composer does not do today.

**The charter entry** M14 writes into `docs/charter.md` §19, with §4.4's sentence amended in the same commit. It cites the ticket's record of the ruling, which is where the owner's own words are kept, and names the refinements as the UX wave's:

> 2026-12-02 (the owner's ruling, as board ticket 951 records it; `docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`, DL-8): §4.4's "memory-budgeted, never a fixed timer" is amended. On a laptop an idle session's engine is released after the idle time, 15 minutes by default, whether or not its tab is open; a session with a running turn, background tasks or workflows, a pending request, queued messages or a held peer message is never released, nor one marked Keep running or connected to a server listed as stateful; a released session resumes transparently when the person types or sends, and a message addressed to it resumes it. Why: at about ten live sessions the 25% budget rarely binds and every session in a tab strip was held, so idle engines kept 2.7 to 4.2 GB. Refinements by the UX wave's session, shown to the owner with the change (the same spec, DL-16 and DL-17): the session shown in the focused window is not released while it stays so, and is due no sooner than two minutes after it stops being so, without its idle time starting over; and the idle time is the existing `supervisor.idleExitMinutes`, whose default moves from 10 to 15, for sessions with and without a tab and for the supervisor's own exit. The clock itself is P5's (O2 M2), which released a session with no tab while the app was connected and left that question open to the owner; this ruling keeps it and extends it to sessions in tabs. The budget and a server's 24 hours are unchanged. The alternatives the owner was given: a lower budget with macOS memory-pressure signals; no change.

### 4. Browser tabs suspend when unseen (M8; the owner's ruling as the ticket records it, DL-9)

A browser tab not shown in any window for 10 minutes is suspended: its page's process is discarded and the tab keeps its URL, title, favicon and zoom, exactly the state a tab suspended by the cap has today (`TabStore.suspend`). On return it loads again with its scroll position restored.

Never suspended: a tab an agent is driving (under a debugger lease, `driven`); one playing audio; one downloading; one loading; one with no address to load it again from (`about:blank`, a popup its opener wrote into, an empty address), whose document a suspension would lose for good; any tab the cap's own rule already spares (`TabStore.capVictim`'s eligibility: an internal tab, a tab inside takeover grace); and a tab the person has typed into since its last navigation (the UX wave's refinement, DL-20), because a reload would lose what they typed. Typing is a key event from the person to the page, and the mark clears when the main frame commits a navigation.

- The check runs on the memory sampler's existing 15 s tick; no new timer. The period is `BROWSER_IDLE_SUSPEND_MS` (600,000) in `src/shared/browser/tab.ts`.
- "Not shown" means placed in no pane: a tab placed in a hidden, minimized or covered window counts as shown, since the cap already spares placed tabs. It is measured from when the tab left its pane (or its view was made), not from when it was last shown.
- Scroll and history are restored through Electron's navigation history: the entries and the active index are read before the view is destroyed and restored into the new view, which reloads the active entry with its page state. They are held in memory only and never written to `tabs.json`, because page state carries form contents. Where restore fails, the URL loads and the recorded scroll offsets are applied after load; where it lands with the page at the top (a page that restores its own scroll by hand), they are applied once. The tick finishes the suspension, offsets read and history kept, before the soft cap picks a victim.
- No notice is sent to the session: the tab shows as suspended tabs do today.

What stops with the page is everything the page was doing: its timers, its sockets, a job a web app was running in it, an upload. That is the point of the change and also its cost, and it is the owner's to see (V2).

Expected: about 115 MB or more back per hidden tab after 10 minutes [M for a toy page].

### 5. The idle heartbeats (M10)

- A status is re-published for a memory sample only when the sampled tree has moved by 2% or more since the last published value; the sample's time moving alone is never a change. The budget's own evaluation still reads every sample. With that, the per-sample rebuild of every row's status in `src/engine-host/supervision.ts` has nothing to do on a quiet sample.
- The 10 s process sample asks `ps` for `pid`, `ppid` and `rss` only. The command line, start time and state are read for the pids of session trees alone, when a reap or a holder check needs them. Reading every process's arguments is what makes the machine-wide `ps` cost what it does.

The 30 s `ui_prompt_read` ask is left as it is. After M3 it is one validated delivery per ask, a third of a message per second at ten sessions, and answering it anywhere but the composer would risk a plugin-facing behaviour for nothing measurable.

*Who issues it (M10, 2026-12-02): a mod, not the engine.* The probe's fixtures settle it without a new run. Every fixture whose host attaches the surface with `ui_prompt_read` among its answers, on an engine carrying only its built-in plugins, receives no `ui_prompt_read` at all: 168 fixtures on 2.1.322, nearly all under `spikes/protocol-probe/fixtures/uxwave/`, each attached for 35 s or more and the longest for 588 s (`uxwave/u3-tasks-r1.jsonl`), and the same with `sminos` loaded. The only asks in the fixtures are a test mod's own reads (`pass3/mods-surface-prompt-access.jsonl`). The 30 s period seen in real journals is a mod's: a mod that reads the prompt through the mod API on its own 30 s clock from each session's start. Those fixtures run a newer engine than the pin (2.1.309), but a mod's own clock settles the question whatever the version. So the ask is the cost of a person's mods. The scene's stub keeps asking every 30 s because the owner's stated load includes such a mod; on a profile without one an idle session receives no ask at all.

### 6. The renderer

**One delivery per event (M3).** Today each `client.on(name, listener)` registers its own bridge listener, so every listener takes its own context-bridge copy, zod parse and address lift of every event. The client instead holds one bridge subscription per event name, validates and lifts each payload once, and hands the same value to every listener of that name. For `session.eventBatch` listeners declare what they want, a session, a set of event kinds, or both, and the client reads the batch's `appSessionId` and its events' `kind` fields from the raw payload before validating. A batch no listener wants is dropped unvalidated: in practice a batch of deltas alone for a session with no mounted reader. A batch somebody wants is validated once and delivered once to each listener that wants it, so a batch carrying a prompt ask or an attention event still reaches its listener exactly once, whatever session it is for. X2 holds: nothing unvalidated is ever delivered, and an invalid batch is dropped as it is now.

Considered and not taken: filtering in main, so an unwanted batch is never sent to the window. It needs a subscription protocol between each window and main, with a race at every reload, to save one structured clone per batch, and M11 divides those batches several times over for exactly the sessions it would filter.

**Stores notify by key (M4, conditional).** The transcript store is one zustand store whose every batch does `set({ entries: {...} })`, which runs every subscribed selector of every mounted view and row whatever session the batch was for. Its entries move behind a keyed store, where a write to one key runs only that key's subscribers, and the components that read `entries[key]` read through a keyed hook. The store's public methods and their semantics do not change. Claude Desktop's shape (a Map of per-session stores) and T3's (atom families) reach the same end; a keyed store in front of the existing one is the smallest step from here. It is conditional because, at the owner's load, only a shown session writes to the store, so the cross-session cost may be small.

**Retention is bounded (M4, conditional).**
- A block's delta ids leave `seen` when its `assistant.block.complete` applies; a late duplicate of such a delta must change nothing, which a test pins. If the reducer cannot give that guarantee for some event form, deltas are deduplicated by a per-block high-water mark instead; either way the id set stops growing with every delta.
- `HistoryPager.held` drops a block's deltas when the block completes, since the complete event carries the text; a rebuild from `held` derives the same rows, which a test pins.
- A detached transcript keeps its derived state only while it is among the 16 most recently shown keys (T3 remembers 16 threads; Claude Desktop 50 scroll snapshots). An evicted key keeps the reader's own state (what they expanded, where they follow) and drops its events and rows; it hydrates on return as any key does. The module-level source cache in `src/renderer/src/transcript/source/ipc.ts` is pruned with it.

**The streaming row highlights incrementally (M5a).** The highlighter keeps, per open stream, the lines already tokenized with the grammar state at the last complete line; it recognises a request whose code extends a kept stream (same language and themes, and the kept text is its prefix) and tokenizes only what follows the last complete line. This runs where highlighting runs today, on the main thread, with the same Shiki engine and themes, so colours are unchanged, which a test pins. The token cache is bounded by characters (1,000,000) and not by entry count, so one long block cannot fill it with its own prefixes. The plugin's interface to Streamdown does not change (`null` first, then the callback). The proof is a count: lines tokenized per delta. The whole-text passes per batch (`holdBackTable`, `readMarked`) and the open turn's re-render scope are fixed here too where the attributed timings show them at the floor.

**Highlighting in a worker (M5b, conditional).** If a long task over 50 ms remains in the burst after M5a, tokenization moves to a Web Worker. The token cache and the per-stream bookkeeping stay on the main side, so a cache hit never crosses to the worker and the worker holds only grammar state. If the worker cannot start, or a request waits past 4 s, the main-thread tokenizer answers.

The shown row keeps its cadence: text still arrives per batch, about every 16 ms. Claude Desktop commits at 33 ms even for the session being read; taking that here would raise the delta-to-frame latency `e2e:local-latency-daemon` measures and change the feel of the session being read, which is a taste call nobody asked for (DL-10).

**Finished markdown parsed once (M6, a spike).** MAWS unmounts a hidden tab and virtualizes rows, so every tab switch and every scroll back re-parses every visible reply. T3 measured thread switches at 151 to 166 ms of parse time falling to 64 ms with a cache of parsed blocks. Whether Streamdown lets a finished block's parse be reused across mounts with identical output is not known, so this is a spike with promote-or-discard criteria.

**The quiet shell (M7).**
- The sidebar's list reads a projection of the session records that ignores fields that only move while a session streams (its transcript's size, its last-record time when the session is already first among its siblings, and the digest's streaming fields). An append to a session's transcript then changes no list and re-renders no row but the session's own.
- The sessions store moves behind the keyed store, so one record's change copies no Map of 5,000 (conditional on `time.sessions.write`).
- A surface that is not shown does no work. One hook, `useShown()`, is false when the document is hidden, when a page (the board, Settings) covers the main region, or when the panel is collapsed to no width. Under it: a transcript surface freezes its rows and reads its state once on return; Review neither re-reads nor re-highlights, and reads once on return; the cards' diff read waits; row timers stop. Today the main region and the panel bodies stay mounted and rendering behind the board page and behind a collapsed panel.
- File-tab holds follow what is shown. `src/renderer/src/tools/code/viewer/viewer-store.ts` holds the parent directory of every file tab of every session, shown or not, and mawsd lists every held directory every 2 s. The hold is kept for the file tab that is shown and released for the rest after the Files tree's existing 5 s grace.
- Row timers share one clock aligned to whole seconds that runs only while a label is mounted and shown (T3 measured three background chats falling from 3 frames/s to 1).
- The board store keeps its `board` object when a read returns the same content, so an unchanged board re-derives and re-renders nothing.
- `content-visibility: auto` with an intrinsic size on sidebar session and project rows; an audit of unqualified `:has()` selectors and of layout reads on the streaming path, fixed where found (T3 cut one restyle from 4,316 elements to 5 this way).

**The largest part of a tab switch (M18, conditional).** M1's *switch* diagnostic times a switch's parts. M18 takes the largest one if it reaches the floor (30 ms per switch and more than twice its spread), by the mechanism decided here for each: markdown parse is M6's cache; measurement and layout is a snapshot of measured sizes and the scroll anchor per key, kept for the 50 most recent keys and seeded into the virtualizer on mount (Claude Desktop's shape); query refetches are a 5 s `staleTime` on the queries a switch fires again, where the query's data is also pushed by an event. If the largest part is the `session.events` round trip or the reduce, no mechanism is decided here: reusing a kept key's state runs against the rule that a key with no holder starts over from the snapshot (the two id forms), so it returns to this spec's author as a design fork with the number.

### 7. Git, files and the usage reader (M9, conditional)

Ticket #908 added the 5 s re-read days before this spec because FSEvents drops events outright, and no stat cheaper than `git status` sees a write anywhere in a worktree. That bound stays: a lost event still costs about 5 s. What changes is what each read costs and when reads run at all.

- A re-read is `git status` alone. The other commands of a pass (`rev-parse`, `stash list`, `remote`) run when the status differs from the last one, on a head, refs or index event, and on a root's first read.
- Porcelain does not show everything those commands read: a remote's URL changing, or a stash pushed with no worktree change left behind, moves no line of `git status`. So a root that has had only status-alone re-reads runs the full pass at least once every 60 s. A test changes only such metadata in a linked worktree, silently, and sees it within that bound.
- On macOS an event whose path the root's prune rejects (what git ignores, the object stores, nested checkouts) starts no pass. An event with no filename still does.
- The session cards ask for counts without the patch: `git.diff` gains an optional `patch: false`, under which the service runs `--numstat` alone and answers an empty patch.
- A files listing reuses the root's ignore rules until their inputs change, which the watcher already detects, so a listing spawns no git.
- With M7, no panel surface holds a git or files watch while it is not shown. What remains is what visible consumers hold: the composer's watch of its session's checkout and the cards'. Their cost is bounded by this section: one `git status` per root per 5 s while nothing changes.
- Main's usage reader watches its directory and falls back to its 2 s `readdir` only when the watch fails (its own reading, the *usage* contrast).

Considered and not taken: backing the re-read off to 60 s in a quiet tree. It would make a dropped event cost a minute, undoing #908 for the case it was written for.

### 8. The engine host and the daemons

**Stream cadence follows what is shown (M11, conditional).** The engine host flushes every session's events 16 ms after the first. For a session nobody shows, it flushes after 250 ms while the pending batch holds only deferrable events and stays under 256 KiB; any other event, or reaching that size, flushes the whole pending batch at once, so a request, a turn's end or an attention item is never delayed, order is kept, and a slow window cannot build a large message. A kind is deferrable when it only extends something already announced (text, progress, counters) and raises no attention item, lifecycle change or notification: `assistant.block.delta`, `tool.progress`, `subagent.progress` and `workflow.progress`, and any other kind the counted scene shows arriving at more than 5 per second per session that meets that test (what a `thinking_tokens` frame becomes is the likely one). The list is one constant. A session becoming shown flushes at once and returns to 16 ms. Events are not merged or dropped: the same events with the same ids and seqs arrive, in fewer messages, so X1, X13's ring and every replay path are untouched. The shown set is `host.interest`'s `shown` (§3); a client that sends none has all its interest treated as shown, which is today's behaviour. H0 is untouched: the engine's frames arrive as they do now whoever is watching.

Considered and not taken: merging consecutive deltas of one block into one event, as Claude Desktop does. It divides per-event work as well as per-message work, but it changes which events exist, and the ring, the journal's replay and id deduplication all key on them.

**Per-frame work, the append chain and the follow (M12, conditional; after #940).**
- The catalogue is cloned only after the revision check says it changed.
- The per-frame status build and stringify for the change signature is replaced by marking the status dirty where it is written.
- A transcript's summary is recomputed at most once a second per file while appends continue, trailing; the index emits `session.changed` for a record whose only moved fields are its transcript size and last-record time at most once every 2 s per session, trailing.
- The journal's rows of one loop turn are written in one synchronous write, before any ack or emit of that turn, so the order "journalled before acknowledged" holds. Taken only if `time.journal.write` reaches the floor.
- The follow is held for a shown session and released two minutes after it stops being shown, where today it is held for every session in interest (K11). Taken if the *owners* diagnostic or M17 puts follows at the floor. A session shown again starts its follow as a first page does today.

**The daemons' memory (M13, conditional per suspect).** M17's real-day reading places K2 by owner on a real profile, and M1's *owners* diagnostic reproduces what it can on the seeded one. M13 takes each suspect at the floor, by the mechanism decided here:

- the event ring is capped by bytes (8 MiB per live session) as well as by count; older ranges rebuild from the journal, as an exited stream's already do (`EXITED_RING`);
- exited and released rows beyond `EXITED_ROWS_MAX` are dropped with their per-session maps;
- the spine's per-session `seen` sets and the `git.lsFiles` cache are bounded by least recent use;
- mawsd's idle collection treats a stream of batches as activity only for the session they belong to, so one streaming session does not hold collection off for the whole process (`src/shared/host/idle-collect.ts`);
- session records held in the spine's read model, main's mirror and the renderer are not deduplicated here: that is one design across three processes, and it becomes its own ticket if the reading puts it over 100 MiB.

### 9. What is cut, and what it would take to return

- **The live floor: what a live engine costs that release does not touch.** Stdio MCP servers are about 40% of an idle tree [M, 2026-09-28], and each session starts its own copy of each; imported Chrome extensions load into the browser's profile at every boot with no tab open (unmeasured). Sharing MCP servers across sessions would need a proxy in front of the engine's own MCP client, and loading extensions lazily changes when an extension's background page first runs; neither is designed here. M17 writes both numbers in this paragraph: the children's share of each live tree, and the extension processes' footprint with no tab loaded. Sharing returns if the children are over half of the live trees' memory with three or more sessions live; lazy loading returns if the extensions hold over 100 MiB with no tab loaded.
- **One memory-pressure signal fanned out.** Its two large consumers were engine eviction and tab suspension, and the owner's rulings put both on timers. What is left are renderer caches this spec bounds by construction. Under pressure, then, nothing in MAWS speeds up a release. M17 records the machine's memory-pressure level through the day; the signal returns if that reading shows pressure above normal while sessions sit idle inside their 15 minutes.
- **Large payloads off the event stream.** Carrying a tool result's image as a reference changes X1's tool-result shape on the live path and on both replay paths. M13's byte cap on the ring takes the memory. What remains is the copy cost of each large frame; M17 counts frames over 256 KiB per hour on a real day and the scene prices one, and it returns as a ticket if the product of the two reaches the floor.
- **A cap on live xterm instances.** The owner's load has no terminal, the scene has none, and an emulator's cost is unmeasured, so a win could not be proven here. Ticket at Landing 3.
- **The board's Python spawns.** The 4 s read while the board shows is the Task Board's own acceptance bound (a stopped session shows within 5 s), and its cost is `sminos`'s start, which is outside this repository. This spec takes only the unchanged-read re-render (M7). The fix belongs to `sminos`: an importable module so its bytecode is cached between starts, and a long-lived watch or a liveness stamp so a reader need not start it at all. The UX wave's session files that ticket now.
- **Filtering in main; merging deltas; a 33 ms cadence for the shown row; a 60 s git re-read.** Each is answered where its section weighs it.
- **Swapping the markdown parser or the highlighter** (T3's moves). T3 paid in colour fidelity for the highlighter, and Streamdown's plugin chain is load-bearing here.
- **The journal's growth, the documents database's fsync on the host loop, the phone page's heartbeat.** Each has its own tracker row and owner.

### 10. What the person will see change, and what is the owner's

Shown to the owner before the landing that carries each (the ticket requires it). The first two are the rulings themselves with what this spec added to them.

| # | Change | Landing |
|---|---|---|
| V1 | **Idle sessions stop.** On a laptop, a session idle for 15 minutes shows the released mark even with its tab open. Typing in its composer starts it again; the first reply waits for the resume, which M16 measures. The session shown in the focused window is not stopped while it stays there. A session connected to an MCP server listed as stateful is never stopped. A session with no tab now stops after 15 minutes where it was 10, and the background service's own exit moves with it, because there is one setting. What the owner is shown states their own stored idle time and what their machine will therefore do: a stored 10 becomes 15, any other value is kept, and with it unset or long, sessions in tabs keep today's behaviour for that long. | 1 |
| V2 | **Hidden browser tabs unload.** A tab not shown in any pane for 10 minutes unloads, and reloads when returned to; one placed in a minimized or covered window still counts as shown. Scroll and history come back; anything the page was doing stops when it unloads (its timers, sockets, a job running in it, an upload), and state that lived only in the page's memory is gone. A tab the person typed into since its last navigation is left alone, as is one an agent is driving, one playing audio, and one downloading. | 1 |
| V3 | Session info's memory figure, its sample time and the budget's total move when the figure moves by 2% or more, not every 10 s. | 1 |
| V4 | A session not among the 16 most recently shown opens through its loading state on return, as on its first open of the day, rather than showing its previous rows first. What was expanded stays expanded. | 2 |
| V5 | A surface that was hidden (behind the board page, in a collapsed panel, in a hidden window) catches up in one step when shown. | 2 |
| V6 | Anything that shows live text or progress of a session nobody has on screen updates up to four times a second, not every frame. | 3 |

What is still the owner's, and is not decided by this spec:

- **Which of their MCP servers hold state.** Only they know. A server not listed is restarted with its session after a release. Asked with V1.
- **The resume numbers.** M16's seconds, on the pinned engine and on a real profile, and its re-cached prefix go to them with V1, before M14 is built. If the cost changes their mind about the ruling or its 15 minutes, M14 changes with it.
- **Their own stored idle time.** Only their settings file says what it is. The message that shows them V1 reads it and says what their machine will do; the value is never written into this repository.
- **The real-day reading.** M17 runs on their profile for a working day, twice, only with their OK at each time, and only summaries they have read leave the machine. It gates nothing. Its fallback "before", a few outside-only footprint snapshots of the build they have installed today, is taken now; those values go to them only.
- **The refinements this spec added to their rulings:** the attended session's exemption, the typed-into tab's exemption, and one clock at 15 minutes. Each is in the person's favour or a simplification, and each is reported to them with V1 and V2; none is presented as theirs.

## Decision Log

The standing record of the decisions this spec rests on. An entry is rewritten in place when its decision changes; history is git. "The UX wave" is the session that holds the ticket and directs this spec; where an entry came from a review of `7884c8698`, it names the finding and the UX wave's ruling on it.

| # | Decision | By | Why |
|---|---|---|---|
| DL-1 | A lean instrument: deterministic counts are the proof of every milestone and take no measured-lane time (unit tests on the pool, the counted scene on a macOS lane); memory comes from a real-day reading plus targeted diagnostics; sampled CPU and footprint are compared on the mini once per landing. The two rulings are built first and do not wait for a baseline. | the UX wave's direction on both reviews, 2026-12-02; it replaces "a measured harness and a baseline before any optimization" | The rulings carry most of the memory and need no measurement to justify; counts cost no mini time and do not flake; a scratch profile cannot show the real profile's memory. |
| DL-2 | Sampled measurements run only on the mini's measured lane, through `scripts/ci-gate.sh`, as an A/B/A in one job. The tolerance is the greatest of the baseline's spread, the same job's base-arm gap and a measurement floor; a flag is confirmed only by a repeat of the flagged window; inconclusive is told apart from a confirmed regression. No absolute bound; exact zeros only for counts. | the UX wave, 2026-12-02; the stop rule is the buildability review's sixth P1, accepted | The author's laptop is too loaded to measure on, jobs drift, and per-session costs sit near resolution. |
| DL-3 | Conditional milestones are built only if a reading that attributes their cost reaches the floor (Design §2); each names its diagnostic contrast or attributed timing with unit, window and spread; a cut is recorded with its reading. Readings for work that waits for #940 are taken after #940. | the UX wave, 2026-12-02; attribution is the buildability review's fourth P1, accepted | An inferred cost that measures small does not pay for its change, and a process's total CPU does not say which piece of work spent it. |
| DL-4 | A render-count gate at unit level (React commits per surface while several sessions stream) is the standing regression guard, in class 1a, and P-commits is proven there and nowhere else. | the UX wave, 2026-12-02; the buildability review's P2 on P-commits, accepted | Counts are deterministic and cheap anywhere; T3 gates on them for that reason. |
| DL-5 | The probe reports through files. The instrument adds no IPC name and no wire entry. | this spec, 2026-12-02 | The wire's generated files are where every in-flight branch collides, and a measured wire should not carry its own measurement. |
| DL-6 | Order against the branches in flight: only M12 waits for #940, because only it changes #940's files (`src/engine-host/fs/`, `src/services/index/`). Nothing touches #934's (main's `ssh*`, the machine menu, Settings › Org). | the design review's P1-1, accepted by the UX wave, 2026-12-02 | The rulings and the heartbeats share no source file with #940. |
| DL-7 | Three landings from the one branch name, each ending with the xhigh review panel: the rulings and the heartbeats; the scene and the renderer; the services and the daemons. | the design review's P1-1, accepted by the UX wave, 2026-12-02 | What the owner ruled reaches them first; a comparison's base must be a master commit; a long-lived branch would drift. |
| DL-8 | Engine release: an idle session's engine is released after a configurable idle time, 15 minutes by default, whether or not its tab is open; sessions with a running turn, background tasks or workflows, a pending request, queued messages or a held peer message are never released; a released session keeps its row and transcript and resumes on Send. Amends charter §4.4's "never a fixed timer". | the owner's ruling of 2026-12-02, as the ticket's comment of 03:45Z records it | Design §3. The alternatives put to the owner: a lower budget (about 15%) with macOS memory-pressure signals; unchanged. |
| DL-9 | Browser tabs: a tab not shown in any window for 10 minutes is suspended and reloaded on return with its scroll restored; a tab an agent is driving, or one playing audio or downloading, is never suspended. | the owner's ruling of 2026-12-02, as the same comment records it | Design §4. The alternatives put to the owner: on memory pressure only; never. |
| DL-10 | The shown session's stream keeps its per-batch cadence. Only what nobody shows is slowed. | this spec, 2026-12-02 | The feel of the session being read is a taste call nobody asked to change. |
| DL-11 | Verification: two independent reviews of the spec and one confirming round on its revision; class 1a and `e2e:desk-web` on the pool at every milestone's head; each milestone's named e2e groups on the mini; one sampled comparison per landing; each landing runs the whole Mac set and ends with the doperpowers:review-code xhigh panel. | the UX wave, 2026-12-02 | "No behaviour lost" is an acceptance criterion, and the change spans every process. |
| DL-12 | Heap snapshots, CPU profiles and probe files are never committed, and nothing but a sanitized summary (names of constructors, functions and counters with sizes, times and counts; no strings, paths or contents) ever leaves the machine that made it, a real profile's or the scene's. The stream profile holds rates and sizes only. | this spec, 2026-12-02; "sanitized summaries only" is the buildability review's fifth P1, accepted | The repository is public, and a heap snapshot of a real profile holds transcripts. |
| DL-13 | The cuts of Design §9 stand as written there, each with its condition for returning. | the UX wave and this spec, 2026-12-02 | Each cost left alone is named, so it can be picked up when its condition holds. |
| DL-14 | Before M14 is built, M16 measures what a release costs: the resume's seconds at 1 MB and 100 MB on the pinned engine and at least one figure from a real profile (past resumed launches read from the owner's existing journals, or one timed deliberate resume), and on the stand-in, with two stdio MCP servers, the request prefix and cache lifetime before release against after resume. Both go to the owner with V1. M17 never gates this: its observations are marked unavailable when absent. | the design review's P1-3, accepted by the UX wave; completed by the confirming round's ruling on it, FIX, 2026-12-02 | The ruling was made without either number. |
| DL-15 | After M0, a one-day probe on the owner's real profile, summaries only, with their OK at that time, and again at the end. It ranks the costs, places K2, and gives the whole-tree footprint's before and after. Its fallback "before" is a few outside-only footprint snapshots of the owner's installed build over a working day, taken now with no probe and no branch build; those values go to the owner only, never into the repository. | the design review's P1-4, accepted by the UX wave; the fallback is the confirming round's ruling on it, FIX, 2026-12-02 | No scratch profile reproduces a real one's history, plugins or pages. |
| DL-16 | The session shown in the focused window is never released while it stays so, and attention defers its release without restarting its clock: it is due at the later of `idleSince` plus the idle time and the end of attention plus a two-minute grace. | the design review's P2-3, decided by the UX wave as a refinement in the person's favour and reported to the owner; made a deferral by the confirming round's new P1 (the text had the clock restart), ruled FIX, 2026-12-02 | The person should never watch the session in front of them stop, and looking at a session should not buy it another fifteen minutes. |
| DL-17 | One idle clock: `supervisor.idleExitMinutes` is the only setting, default 15, for tabbed and untabbed sessions and the supervisor's own exit; a customised value carries over; no new setting. | the UX wave's own call, 2026-12-02 | Two idle times that differ by five minutes are a setting nobody can explain. |
| DL-18 | The first keystroke in a released session's composer acquires it. | the design review's P1-2, accepted by the UX wave, 2026-12-02 | The charter already says typing resumes it, and it hides most of the resume's wait. |
| DL-19 | A message addressed to a released session resumes it and is delivered once, for each source: a peer's message, a `sminos` wake, the board's waker, a channel mention. A test each. | the design review's P2-4, accepted by the UX wave, 2026-12-02 | Release now reaches sessions other things talk to. |
| DL-20 | A browser tab the person typed into since its last navigation is never suspended. | the design review's P2-5, accepted by the UX wave, 2026-12-02 | A reload would lose what they typed. |
| DL-21 | V1 asks the owner which of their MCP servers hold state; the idle row's note names stateful servers, and the stateful row is shown whenever the budget or the idle release is on. | the design review's P2-2, accepted by the UX wave, 2026-12-02 | A server's in-memory state is lost at a release unless the server is listed. |
| DL-22 | `realistic` is drawn from the journal statistics (median 1 row per active second, p99 20, max 102; 66% ping; 76% of content deltas tool input) and corrected from M17's counters; 49 deltas per second is `burst` alone. | the design review's P2-1, accepted by the UX wave, 2026-12-02 | A scene that streams flat out all the time overstates every streaming cost. |
| DL-23 | M5 is two: M5a, incremental highlighting on the main thread with a counted proof; M5b, the worker, conditional, with the token cache on the main side. | the design review's P2-6, accepted by the UX wave, 2026-12-02 | The quadratic re-tokenizing is the verified cost; the worker pays only if a long task remains. |
| DL-24 | Moving the sessions store behind the keyed store is conditional. | the design review's P2-7, accepted by the UX wave, 2026-12-02 | Its cost is inferred. |
| DL-25 | The live floor (MCP servers per session, extensions loaded at boot) is recorded in §9 with M17's numbers and the conditions under which each returns. | the design review's P2-8, accepted by the UX wave, 2026-12-02 | It is the largest cost this spec leaves alone. |
| DL-26 | The `sminos` ticket (an importable module; a long-lived watch or a liveness stamp) is filed now by the UX wave. | the design review's P2-9, accepted by the UX wave, 2026-12-02 | The board's spawn cost is not this repository's to fix. |
| DL-27 | M1 times a tab switch's parts, and M18 takes the largest if it reaches the floor. | the design review's P2-10, accepted by the UX wave, 2026-12-02 | P-switch names a total nobody can act on. |
| DL-28 | The follow, which outlives a released engine, is in the attribution, and is keyed on `shown` if it reaches the floor (M12). | the design review's P2-11, accepted by the UX wave, 2026-12-02 | Release would otherwise free the engine and keep its history in the host's heap. |
| DL-29 | The design review's P3s: V1 says laptop only; the large-payload cut is priced by its real rate; the pressure cut says what nothing does under pressure and how its return is judged; the file-tab holds fix is named (M7); M10 records who issues `ui_prompt_read`; the visible-changes list leads with the two rulings and carries the resume wait, the stateful servers, the attended exemption, typed tabs and "work in a hidden tab stops". | the design review's P3s, all accepted by the UX wave, 2026-12-02 | Each makes a statement of the first version exact. |
| DL-30 | The peer build's variant is passed through to peer preparation, so a load group's peer is a harness build while `e2e:cross-build`'s stays plain; the named-group path is tested end to end. | the buildability review's first P1, accepted by the UX wave, 2026-12-02 | The scene needs the harness build, and the gate builds a peer plain today. |
| DL-31 | Every arm proves it ran the workload (Design §1's validity checks), and the stub's wire and on-disk contracts are specified apart (Interfaces §B). | the buildability review's second P1, accepted by the UX wave, 2026-12-02 | A comparison of two arms that did different work compares nothing. |
| DL-32 | The hops are defined (Terms), and Acceptance 4 is stated per hop: frame parity at H0, batching ratios on H1 to H3, zero listener runs and validations only for unwanted delta-only batches, prompt and attention batches exactly once. Bytes are marked unavailable where only messages are counted. | the buildability review's third P1, accepted by the UX wave, 2026-12-02 | "At every hop" was wrong for the hop that is never batched. |
| DL-33 | Daemon and renderer memory is attributed by owner, by retained size or by release-one-owner contrasts, in diagnostic replays; renderer retention is read from an accelerated replay as a slope. | the buildability review's fifth P1, accepted by the UX wave, 2026-12-02 | Self size by constructor does not say who is holding what. |
| DL-34 | M9's fast path keeps a bounded full pass (once every 60 s) for metadata porcelain does not show, with a test of a silent metadata-only change in a linked worktree. | the buildability review's seventh P1, accepted by the UX wave, 2026-12-02 | A remote's URL or a stash can change without a status line moving. |
| DL-35 | The buildability review's P2s: the sampled comparison is per landing, and M6's promotion is settled by a same-head off-and-on comparison; with the panel hidden the claim is zero panel-owned holds plus a bounded residual from visible consumers; the unshown batch has a byte guard; the summary has a stated contract (Interfaces §B); the renderer's counters are counted and read in the page's own world; the host's load is a separate 30-second series. | the buildability review's P2s, all accepted by the UX wave, 2026-12-02 | Each closes a gap an executor would have had to guess across. |
| DL-36 | The counted scene runs on a macOS lane only: a hosted macOS runner or the mini's ordinary lane, never Linux. | the confirming design review's new P2, ruled FIX by the UX wave, 2026-12-02 | Watch-tree pruning and a hidden window differ on Linux, so the git and hidden-window counts there would not be this product's; counts do not care how fast a hosted runner is. |
| DL-37 | Landing 1 keeps its order. Its gate before the merge is its milestones' unit and e2e checks; its sampled comparison is retrospective, with the product revisions before and after Landing 1 pinned apart from M1's driver. A confirmed regression found there is answered by a revert of the offending milestone when it is placed on one that is not a ruling, and by a P1 fix-forward ticket when it lies in M8 or M14 or cannot be placed. | the confirming buildability review's P1 on Landing 1's gates, ruled FIX by the UX wave, 2026-12-02 | The rulings go first; a comparison that mixes two drivers or a moved master compares nothing; and what follows a regression must be decided before one is found. |
| DL-38 | M0 records what M17 needs: one histogram of stream rows per active second across sessions, content-delta subtype and ping counters, and a once-a-minute physical-footprint and memory-pressure sample; `load-day start` confirms fresh samples from every intended process before the day counts. | the confirming buildability review's P1 on M17's inputs, ruled FIX by the UX wave, 2026-12-02 | A 5 s cumulative counter cannot give a per-second distribution, heap is not footprint, and a process that started before the switch would otherwise report nothing for the whole day. |
| DL-39 | What the owner is shown with V1 states their own stored idle time and what their machine will do; that value never enters the repository. | the confirming design review's addition to the migration reading, ruled FIX by the UX wave, 2026-12-02 | A stored null or long value means sessions in tabs keep today's behaviour, which only their own settings can tell them. |
| DL-40 | The confirming buildability review's other items: the stub's counts are read per session on request and at teardown, not only at a turn's end; the usage reader is gated by a process-CPU contrast with its poll on and off, not by a wall-time timer around awaited I/O; M4's retention gate is defined wholly from the accelerated replay and a fixed day from the owner's stated load, with M17's counts a cross-check; a flag in a history-dependent window repeats the whole scene; and a reading no head produces yet is recorded as pending with its first producing head, never as zero. | the confirming buildability review's remaining P1s and P2s, each ruled FIX by the UX wave, 2026-12-02 | Each named a reading the first revision could not actually take. |
| DL-41 | The ruling and its 15 minutes stand after the owner saw what a release costs: no extra cache write (the resumed prefix is identical) and a resume of a few seconds on their own profile, partly hidden by the keystroke's acquisition. | the owner's answer to V1, 2026-12-02, as the UX wave relayed it | M16's numbers reached them before M14 was built, as DL-14 required; the alternatives they were given were 30 minutes and exempting sessions with an open tab. |
| DL-42 | Who asks `ui_prompt_read` every 30 s is settled from the probe's fixtures, not from a journal of the pinned engine: no ask in 168 surface-attached sessions with no mod (2.1.322, `spikes/protocol-probe/fixtures/uxwave/`, longest `uxwave/u3-tasks-r1.jsonl`), the only asks a test mod's (`pass3/mods-surface-prompt-access.jsonl`). It is a mod's clock. | the executor's reading at M10, accepted by the UX wave, 2026-12-02 | A mod's clock does not depend on the engine's version and Design §5 leaves the ask alone whoever issues it, so a measured-lane run would buy nothing. |
| DL-43 | Landing 1 lands without M14. M14 as built resumes a released session for one source of the four DL-19 names, the board's waker; a peer's message, a `sminos` wake and a channel mention to a released session are kept by `sminos` and delivered to nobody, so a session waiting on a peer stalls until the person types in it. M14 waits for SSFSKIM/doperpowers#711 (a message to a session MAWS reopens is held, not recorded) and MAWS #974 (MAWS resumes a session `sminos` holds a message for), and lands on its own after them. | the UX wave, 2026-12-02, its recommendation taken as the default while the owner's answer is open; the owner was told | DL-19 is the condition that makes release safe for sessions other things talk to; shipping release with three of four sources stalling would trade memory for lost work, and the other milestones of Landing 1 consume nothing of M14's. |

## Acceptance

Each item is checked at the head named. Commands are in Concrete Steps. Where an item rests on a conditional milestone the entry check cut, the item's line in the final report carries the reading that cut it, and the reduced item goes back to this spec's author to accept or to take to the owner; it is never dropped silently.

1. **Engine release.** With the idle time at its default on the laptop role: a session left idle in an open tab that is not attended shows the released mark after 15 minutes and its engine process is gone; the first keystroke in its composer starts it, and Send's reply arrives in the same tab; the session shown in the focused window is still live however long it stays there, and is released two minutes after it stops being attended if its own 15 minutes have passed; a session with a queued message, a pending request, the Keep mark or a stateful server is still live; a peer's message, a `sminos` wake, the board's waker and a channel mention each resume a released session and are delivered once. (M14)
2. **Browser tabs.** A tab hidden for 10 minutes has no renderer process and shows as suspended; returning to it loads the page at the scroll offset it was left at, with Back working; a tab under an agent's lease, one playing audio, and one typed into since its last navigation are still loaded after 10 minutes. (M8)
3. **An idle session costs close to nothing.** A session whose sampled tree moves by under 2% publishes no status however many samples pass, and in the counted scene's `idle` window no `session.status` reaches the renderer for a session whose state did not change; the process sample's `ps` reads three columns. (M10)
4. **An unshown stream costs a pre-scan.** In the counted scene's `stream` window, with the shown session and the two unshown ones on the same profile: at H0 each session's frames per second match the profile for all three; on each of H1, H2 and H3 an unshown session's `session.eventBatch` messages per second are at most a quarter of the shown session's; at H4 every batch of deltas alone for a session with no mounted reader costs one pre-scan, no validation and no listener run, and every batch carrying a prompt ask or an attention event reaches its declared listener exactly once. (M3 for H4; M11 for H1 to H3)
5. **A hidden or closed surface costs nothing.** P-commits for the main region and the panel reads 0 with the board page covering main, and 0 for every surface with the document hidden. In `idle.panel-hidden`, panel surfaces hold no git or files watch (the holds gauge reads 0 for every panel owner), the files watch lists no directory, and git spawns are at most one `git status` per 5 s for each root a visible consumer holds, plus one full pass a minute. (M7, M9)
6. **A shown stream costs in proportion to what is on screen.** Streaming a 150-line fence, the highlighter tokenizes no more lines per delta than the delta completed, plus the open line; P-commits case A reads commits in the streaming row's subtree and the follow control alone. In the landing comparison's tested arm, `stream.burst` shows no long task over 50 ms; one that appears is repeated before it counts. (M5a, M5b, and the milestones that reach M2's targets)
7. **The instrument exists.** The counted scene passes its validity checks and its counted bounds on a macOS lane; `scripts/ci-gate.sh . --gates e2e:load --runner macos` completes on the measured lane and its artifact holds `test-results/load/summary.json` to the contract of Interfaces §B; `test/support/load.ts` `LOAD_BASELINE` names a commit with Landing 1 in, three run ids and the workload variant. (M1)
8. **The whole is better and nothing is worse.** Each landing's A/B/A of the measured scene against the master commit it merges onto shows no confirmed regression on a primary sampled metric, and the landing's report lists each primary metric's before and after. The real-day reading's two takes give the whole-tree footprint before and after on a real profile. The aims, reported and not bars: P-idle halved, P-mem down by the engines and tabs released, no long task in the burst. (each landing; M15)
9. **No behaviour lost.** At each landing `scripts/ci-gate.sh . --gates all --runner macos` is green but for failures the base already shows; and the rows of §10 for that landing were shown to the owner before the merge. (each landing)

## Execution

**Verification (DL-11).** The spec had two independent reviews at `7884c8698` (a design review and the `doperpowers:adversarial-reviewer` agent on buildability); the revision at `072af2a01` had one confirming round, whose remaining items this text carries. The branch review is doperpowers:review-code at the xhigh rung (the panel), run once per landing on that landing's range. At every milestone's head: class 1a and `e2e:desk-web` on the pool, and, once M1 exists, the counted scene on a macOS lane. Per milestone: its named e2e groups on the mini. Per landing: one sampled comparison.

What this costs, and what a cheaper bar would miss. About 12 hours of the measured lane across the work, against about 20 for a comparison per milestone: three landing comparisons at about 110 minutes (the first also the baseline's first reading), two more baseline runs at about 50, the diagnostics four times at about 45 (at M1, after #940, and for M11's and M13's after-readings), one stress run, and an hour's allowance for repeating flagged windows. Counts alone would cost no mini time and catch every re-render, message and spawn regression, but would say nothing about CPU, footprint or long tasks, which the ticket asks for. A comparison per milestone would attribute each sampled change to its milestone, which the counts already do more reliably.

### Constraints on every milestone

- **Engine:** never patched (D-1). The scene runs on the stub engine and spends nothing. M16's real-engine measurement runs on the pinned engine against the loopback Messages stand-in, as `e2e:prestart-engine` does.
- **The wire** (`src/shared/ipc/wire.ts`): a change within the major is additive and bumps `WIRE_MINOR`, with `pnpm wire:manifest` regenerating `wire-manifest.json`. mawsd and the app can be different builds, so a writer sends a new optional field only to a peer whose minor knows it, and every reader treats its absence as today's behaviour. Two milestones bump the minor: M14 (`host.interest`'s `shown` and `attended`) and M9 (`git.diff`'s `patch`). Each takes the next free number at its merge of master, as the file's own comment describes for a stand-in; #940 also bumps it, and whichever merges second regenerates the manifest.
- **Probe, counters and timers:** off unless switched on, and when off each call site costs one call that returns at once. A packaged app's default launch runs no probe code.
- **Privacy (DL-12).** No path on anyone's machine, machine name, email or account name in code, fixtures, logs uploaded as artifacts, or this spec. A figure read on a person's machine enters the repository only as a summary they have seen and OK'd. Their stored settings and the fallback footprint snapshots never do: those go to them alone.
- **Tokens only; light theme default** for anything drawn (X7). The only changed copy is M14's settings row, given in Design §3.
- **Where things run:** class 1a through `scripts/ci-gate.sh . --gates static,unit,probes`; e2e groups on the mini through `--runner macos`; one focused test file locally while iterating is fine. Measured jobs run in the mini's idle half (12 to 24Z).
- **Tracker rows** are cited by date and subject, never by line number: the file moves daily.
- **A value handed to several listeners** (M3) is never mutated by a listener; dev and test builds freeze it.

### Sequencing

Two branches are in flight. #940 (`ux-wave/continued-session`) changes `src/engine-host/fs/`, `src/services/index/`, `src/services/lane-a/`, `src/services/sessions/` (not `digest.ts`), `src/services/spine-root.ts`, the wire's generated files and `test/support/session-host.ts`. #934 (`ux-wave/ssh-add-machine`) changes main's `ssh*`, the machine menu, Settings › Org, and also `src/mawsd/daemon.ts`, `src/mawsd/index.ts`, `src/main/app.ts`, `package.json` and `.github/workflows/gate.yml`.

- **Landing 1: M0, M17's first take, M16, M8, M14, M10.** None touches a source file of #940. M14 waits for M16's numbers to reach the owner (its Decisions), and M10 consumes nothing of M14's, so M10 is built while M14 waits. M14 bumps the wire's minor. Against #934 they share `src/mawsd/index.ts` (M0 starts the probe there) by a one-line addition.
- **Landing 2: M1, M2, M3, M4, M5a, M5b, M6, M7, M18.** Test code, the gate's lists and the renderer. `package.json` and `gate.yml` are shared with #934 by list additions; whoever merges second keeps both.
- **Landing 3: M9, M11, M13, then M12 once #940 is on master and merged in, then M15.** M13 touches `src/mawsd/daemon.ts`, which is also #934's; merge master first.
- Each landing is a pull request from `ux-wave/perf-under-load` at that point, and the branch continues from the merged master. A landing's comparison takes as its base the master commit the landing merges onto. Landing 1 keeps this order and merges before the scene exists: its gate before the merge is each of its milestones' unit and e2e checks, the whole Mac set and the review panel, and its sampled comparison is retrospective, the first thing M1 runs (Design §1).

### Plan of Work

### M0 — The probe: every process can report itself

**At its end:** with the probe switched on, main, mawsd, the engine host, the pty host and the render host each append a line every 5 s to their own file, and the renderer's page keeps its counters where a test can read them; a request file makes a Node-side process write a heap snapshot or a 30 s CPU profile; and the line carries everything M17's summary is made from, so a day's reading can be rebuilt from the files alone. Switched off, nothing is written and nothing is exposed.

**Touches:** new `src/shared/perf/load-probe.ts`; one start call in each process entry (`src/main/index.ts`, `src/mawsd/index.ts`, `src/engine-host/index.ts`, `src/pty-host/index.ts`, and the render host's own entry, which the build config names); counter, timer and gauge calls at the sites Interfaces §A names, in `src/shared/host/socket-port.ts`, `src/main/ipc/events.ts`, `src/main/usage/claude-usage-reader.ts`, `src/services/git/runner.ts`, `src/services/task-board/cli.ts`, `src/services/files/watch.ts`, `src/engine-host/process-table.ts`, `src/engine-host/session.ts`, `src/engine-host/journal.ts`, `src/renderer/src/ipc/client.ts`, `src/renderer/src/stores/transcript.ts`, `src/renderer/src/stores/sessions.ts`, `src/renderer/src/transcript/view/markdown/code-plugin.ts`; the preload, beside `src/preload/process-memory.ts`, for the one flag the page reads.

**Interfaces:** exposes everything in Interfaces §A.

**Decisions:**
- Two switches. A test launch sets `MAWS_LOAD_PROBE_DIR`; daemons inherit it from the app that starts them, as they inherit `MAWS_E2E_ENGINE_BIN`, and if a daemon's environment is constructed and drops it, it joins that allowlist. A real profile cannot pass an environment through launchd, so there the probe is switched on by a file in the profile's own data directory, `load-probe.json`, naming the output directory and an expiry at most 26 hours ahead; each process reads it at start, and a probe past its expiry stops and writes nothing more, so it cannot be left on. A process that was already running when the file was written reads it again on `SIGUSR2`, through a handler that does nothing else; no timer watches for the file. The signal already has listeners: mawsd writes its e2e resource report on it under `MAWS_E2E=1` (`src/mawsd/index.ts`, `e2e-seam.ts`), and `src/services/idle-reading.ts` releases its keep-alive on it. The probe adds its own listener beside them and never replaces one (`process.on` adds), so one signal serves each; the re-read is idempotent, so an e2e's signal that also re-reads a missing switch file changes nothing.
- What M17 needs and a 5 s counter cannot give is recorded here. The engine host keeps one histogram, across all sessions and with no session's identity, of stream rows per active second (a second in which a session received at least one), in buckets that double (1, 2, 3 to 4, up to 129 and over); it counts content deltas by subtype (`text_delta`, `input_json_delta`, `thinking_delta`) and `ping` rows. mawsd, once a minute while switched on, reads the physical footprint of every MAWS process by role as `test/support/daemon-idle.ts` reads it and the machine's memory-pressure level; the app's processes come from main's line.
- A snapshot or profile is requested by a file and not a signal because the hosts run with `--disable-sigusr1`; the request is looked for on the sample tick, so no watcher is added.
- The renderer's counters are counted in the page's own modules and read there: the preload exposes only whether the probe is on, and the page then puts `__maws_loadProbe` on its own `window`. A test reads it with `page.evaluate`.
- No timing site is added under `src/engine-host/fs/` or `src/services/index/` here: those are #940's files, and M12 adds its own after #940.

**Does not touch:** any IPC schema, name or wire entry; any behaviour with the probe off.

**As built** (what later milestones consume): the counting core is `src/shared/perf/counters.ts`, free of Node and DOM imports so the renderer bundles it; `src/shared/perf/load-probe.ts` is the Node writer and re-exports every §A name. Beyond §A it exposes `lineField`/`lineEntry` (a role's extra line fields: `app`, `engines`, `resumes`, `machine`), `observePerSecond`, `sessionTag`, `countSpawn`, `probing`, `holdProbe`, `readProbe` and `stopLoadProbe`; `startLoadProbe(role, options?)`. A timer `time.<name>` is a counter whose `n` is summed milliseconds and whose `bytes` is null. Gauges and line fields register while the probe is off and are read only while it is on, so a probe started later by the signal has them. mawsd's `machine` field reads the physical footprint (the kernel's `phys_footprint`, the value `e2e:daemon-idle` reads) with macOS's own `/usr/bin/footprint`, and the pressure level with `sysctl`, so no python3 is ever started; `src/shared/perf/footprint.ts` holds the process inventory and that backend, and `load-probe.ts` only schedules and publishes. Off darwin, or with `footprint` missing, the field is `{ unavailable }` and nothing is spawned. It covers every MAWS process by role: each live pid with a line file; the Electron processes the last `app` line of main and of the render host names (roles `app.<type>` and `render-host.<type>`, each line carrying pid, type, working set and CPU); and the session hosts the engine host's last `engines` line names (each entry's `hostPid`, role `session-host`). Every listed pid stays in the reading, with `footprintKiB: null` where it was not read; when `footprint` read none, `processes` is `{ unavailable }` and the pressure is kept. The output directory, when the probe makes it, is 0700; an existing one is taken only if it is already this user's 0700 directory and not a symlink, and is otherwise refused unchanged. Every file is opened without following a symlink and is 0600. A heap snapshot or CPU profile is written to a new (`O_EXCL`) `<name>.partial` and published under its name by a hard link only once whole, never over a file already there; one the probe stops or expires under is deleted, so a reader never meets a partial artifact. A CPU profile belongs to the probe that started it: a stop or an expiry ends it, and nothing is written after. The switch file is `<userData>/load-probe.json` for every role: main reads `app.getPath('userData')`, the hosts `MAWS_USER_DATA`. Under the switch file a session's number is its order of appearance within that process. A ping is a `stream_event` whose `event.type` is `ping`. Main's `app` entries carry `ext: true` on a pid that hosts an extension (a `backgroundPage` web contents or one at a `chrome-extension://` URL, `extensionPids` over `webContents.getAllWebContents()`), with no URL or id kept; M17 joins them to the machine reading by pid. A probe the switch file started reads the file again at every period before its line, and once more right after it opens its line file and before it arms, and stops when the file is gone, changed or past its expiry, so removing the file stops it with no signal (a probe the environment started never reads it). After the Landing 1 panel: each line carries `proc`, its process's start, and `run`, `<proc>:<arming>`, since a probe stopped and started again, or a successor that reused the pid, appends to the same file with counters from zero (the summary splits counters on `run`, and CPU only on `proc`); a machine reading whose start-time read fails is still published, its footprints unavailable and its pressure kept; on macOS a capture directory carrying an ACL entry is refused, made or taken; the switch file is read only as this user's own regular file of at most 4 KiB, never through a symlink and never blocking on a named pipe (by the probe and by `load-day`); the machine reading counts a pid only while its process started no later than the line that names it (one `ps -o pid=,lstart= -p`), so a recycled pid and the helpers its old file names are left out; and the engine host's `engines` reads each engine's latest raw sample (`memorySample`), not the status's 2%-gated figure.

**Proves:** unit tests that with no switch `count`, `timed`, `gauge` and `startLoadProbe` do nothing and write nothing; that a started probe's line carries every field of Interfaces §A; that a snapshot request produces a `.heapsnapshot` and is removed, and a profile request a `.cpuprofile`; that a switch file past its expiry starts nothing and one that expires mid-run stops the probe; that a running process starts its probe on the signal; that the histogram's buckets hold a known sequence of seconds, and the subtype counters a known mix. Class 1a green; `e2e:supervisor-daemon` and `e2e:layout` green (the entries were touched).

### M17 — The real-day reading

**At its end:** a summary of one working day on the owner's real profile, read by them before it leaves their machine, and in this spec: the costs ranked, K2 placed by owner, the live floor's two numbers (§9), the real stream rates, the large-frame rate, the resume durations, the memory-pressure levels and the whole-tree footprint through the day. The second take, at Landing 3's master, gives the after.

**Touches:** new `scripts/load-day.mjs` with its test; this spec.

**Interfaces:** consumes M0's probe and switch file. Exposes the day summary's shape (Interfaces §C).

**Decisions:** this is an action on a person's machine and happens only with their OK at that time; the UX wave's session asks, and the milestone waits without blocking M16, M8, M14 or M10. `scripts/load-day.mjs start` writes the switch file, signals the processes already running (only the pids of the probe's own roles, never an engine, a session host or an Electron helper: before M0 a `SIGUSR2` terminated main and every host, so on a build without the probe the signal would kill the app; `start` refuses a build whose processes predate the probe), and then confirms that fresh lines are arriving from each process it means to read (main, mawsd, the engine host, the pty host) within two periods; a role that stays silent is named with what restarts it, and the day does not count as started until every running role reports. mawsd is required; the pty host and the render host run only while a terminal or a render needs them, so a role with no process is named as not running rather than silent, and joins when it starts (the probe reads the switch file at start). The summary says which roles reported over which hours, so a daemon-only stretch (the app quit) is told apart from an app day. The owner uses MAWS for a day as they would; `scripts/load-day.mjs summarize` requests one heap snapshot of each daemon, reduces everything to the summary, deletes the snapshots and the raw probe files, and prints the summary for the owner to read. It stops the probe with no signal: it removes the switch file and reduces only once every line file in the directory has been unchanged for two periods and a margin, and a line file that still changed more than three periods after the removal is stated as an error naming its role, with the summary printed and the raw directory kept. `start` signals a running role only when the kernel's caught-signal mask shows it catches `SIGUSR2`, read through a typed `kinfo_proc` reader on an allowlist of verified systems (macOS major version, machine and record size); anywhere else no mask is read, nothing is signalled, and each role is named with what restarts it. The first take runs on a build of M0's head, before M8, M14 and M10 are in it, so the before is a true before. Its fallback is already in hand and needs no probe and no branch build: a few outside-only snapshots of the process tree's physical footprint by role, read with the system's own tools from the build the owner has installed, over a working day, by the UX wave's session. If the owner would rather not run a branch build for a day, the first take runs on Landing 1's master and those snapshots are the footprint's before, which the report then says. `scripts/load-day.mjs outside` reads the same snapshot, so the after is read the same way. The snapshots' values go to the owner only and are never written into this repository. They cover whatever load the day carried, which may be lighter than the stated ten sessions (the first series began with the app window closed and one engine live), so a before taken from them is reported with the live-engine count of each snapshot and compared only at a like count. This milestone gates nothing: M16 and M14 proceed without it, and a reading it has not yet produced is marked unavailable wherever it is cited. Engine trees are split into the engine and its children from the engine host's own process sample. No session id, title, path or text is in the summary: sessions are numbered in order of appearance.

**Does not touch:** product code.

**Proves:** acceptance 8's real-profile line. A unit test over a fixture of probe files pins that the summary holds no string from the fixtures' payloads, ids or paths.

### M16 — Spike: what a release costs

**Question:** how long does the first reply take on a released session, and what does a resume re-send?

**Build:** a measured case beside `e2e/prestart-engine.spec.ts`, in that group, on the pinned engine against the loopback Messages stand-in, with the three 200 ms SessionStart hooks that group already uses: start a session on a transcript of 1 MB and of 100 MB, play a turn, stop the engine as a release does, resume by Send, and time Send to the first row, five times each. The session is configured with two stdio MCP servers, because the order of a tool list is the likeliest thing to break a prefix. The stand-in keeps each request's body: compare the last request before the stop with the first after the resume up to the new user message, byte for byte, and read the cache lifetime their cache markers name. Beside it, one figure from a real profile, taken by the UX wave's session without the day probe: the spawn-to-`initialize` times of past resumed launches (a lower bound on launch to ready, which the journals do not record) read from the owner's existing engine-host journals, nothing written, or, if the journals hold none, one deliberate resume of a long session, timed.

**Observe:** the medians at both sizes; whether the prefix is identical, and its size where it is not; the cache lifetime; the real-profile figure; and M17's real-day resume durations, which are marked unavailable when M17 has not run.

**Verdict:** the numbers, sent to the owner with V1 before M14 is built; the pinned engine's are also written into Design §3 where it poses the question, and the real profile's are written there only with the owner's OK. M17 never holds this up. There is no promote or discard: M14 is ruled. If the 100 MB median exceeds 5 s or a release re-sends a prefix the cache would otherwise have served, that is said plainly at the top of what the owner is shown. The case stays in the group, recording without a bound.

### M8 — Browser tabs suspend after ten minutes unseen

**Expected win:** Design §4.

**At its end:** acceptance 2 holds.

**Touches:** `src/main/browser/tabs.ts`, `src/main/browser/memory.ts`, `src/main/browser/view.ts`, `src/shared/browser/tab.ts`, and their tests.

**Decisions:** Design §4. The suspension reuses `TabStore.suspend` and the cap's eligibility; the new conditions are hidden-for-the-period, not audible (`webContents.isCurrentlyAudible()`) and not typed into. The typed mark is set from a key event the person sends to the page; an agent's input arrives under a lease, which already exempts the tab. A test-only override of the period (`MAWS_E2E_BROWSER_IDLE_SUSPEND_MS`, read only under `MAWS_E2E`) lets one e2e case run in seconds.

**Does not touch:** the count cap, the 2 GiB soft cap, how a suspended tab looks, `tabs.json`'s shape.

**Proves:** acceptance 2. Unit tests on an injected clock pin each never-suspended case, the typed mark's set and clear, and the measure from hide time; one `e2e:browser` case scrolls a loopback page, hides it past the override, returns, and reads the same `scrollY` and a working Back; another types into a field and sees the tab still loaded. The probe's `views.loaded` gauge falls by the suspended tabs (counted). Groups: `e2e:browser`, `e2e:browser-cua`, `e2e:browser-comment`, `e2e:browser-chrome`.

### M14 — Engine release after idle time

**Expected win:** Design §3.

**At its end:** acceptance 1 holds, and the charter carries the entry.

**Touches:** `src/engine-host/idle-release.ts`, `supervision.ts`; `src/shared/ipc/schema/host.ts` and the wire; `src/main/sessions/interest.ts` and where main learns its window's focus; mawsd's relay of interest for remote readers; `src/shared/settings/defaults.ts` (a new settings version, allotted as X15 describes, with the migration of Design §3); `src/renderer/src/settings-tab/rows.ts` and its copy tables, `SupervisorSettings.tsx`, `BudgetSettings.tsx` (the stateful row's reveal); the composer, for the keystroke's acquisition (`src/renderer/src/sessions/setup-actions.ts` has `acquireSession`); the four message sources of DL-19; `docs/charter.md` (§4.4 and §19).

**Interfaces:** `host.interest`'s `shown` and `attended` (Interfaces §G), which M11 and M12 consume.

**Decisions:** Design §3. This milestone is not started until M16's numbers have gone to the owner. `host.interest` keeps flowing for its other readers: the follow's release, the quiet collection and the inactive sweep. The existing reap (`src/engine-host/holder/reap.ts`) and its re-read of the rule at the moment of signalling are unchanged, so a turn that starts as the clock fires still wins, and so does a session that becomes attended. Before writing the charter entry, the executor reads the ticket's comment and confirms the entry says what the comment says. If the composer already acquires on typing, the test pins it and nothing is added. Stateful servers (the owner's answer to DL-21's question, 2026-12-01): the person sets them, in the existing `StatefulServers` row of `BudgetSettings.tsx` (`engine.statefulMcpServers`, chips with suggestions from servers seen in live sessions); the product ships no default naming any server or plugin. Before relying on the hold, the executor confirms the form in which a live session reports a server's name (plain, or prefixed by its plugin), the form the row stores, and the form the release check compares, and makes the three agree, with a test of a plugin-provided server: a mismatch would release a stateful session silently.

**Does not touch:** the budget; the server role; what a released session looks like; how a resume itself works.

**Proves:** acceptance 1. Unit tests pin: on the laptop role a row with interest and no attention is due after the idle time; an attended row is never due while attended; one that stops being attended is due at the later of its `idleSince` plus the idle time and the end of attention plus two minutes, so a row attended past its idle time is due two minutes after, and one attended for a moment is due at its own idle time; each hard reason, the Keep mark and a stateful server hold a row; a server's rows behave as before; a holder that sends no `attended` has nothing of its interest released; the migration turns 10 into 15 and keeps 7, 30 and null. One `e2e:supervisor-daemon` case with a short idle time: a session in a background tab is released, shows the mark, starts at the first keystroke, and answers Send; the attended one stays live. One test per message source of DL-19. Groups: `e2e:supervisor-daemon`, `e2e:available`, `e2e:settings`, `e2e:composer`, `e2e:side`, `e2e:prestart-engine`, `e2e:cross-build`, `e2e:daemon-idle`.

### M10 — The idle heartbeats

**Expected win:** events reaching the renderer with ten idle sessions from about 1.5 per second [I] to the prompt asks alone, a third of one per second; the `ps` sample's CPU from about 1.2% of a core [M on a 935-process machine] to under a quarter of that.

**At its end:** acceptance 3's unit half holds; its counted-scene half is checked once M1 exists. These unit and e2e checks are this milestone's whole gate before Landing 1 merges.

**Touches:** `src/engine-host/process-table.ts`, `session.ts`, `supervision.ts`, `holder/descendants.ts`.

**Decisions:** Design §5. The 2% rule compares with the last published value, not the last sample, so slow drift is still published once it adds up. A reap or holder check that needs a process's command line, start time or state reads them for its own pids at that moment, never from a stale table. Who issues `ui_prompt_read` is written in Design §5. It was settled from the probe's fixtures (a newer engine, no ask in 168 attached sessions) rather than a journal of the pinned engine: a mod's 30 s clock does not depend on the engine's version, and the design's choice to leave the ask alone does not turn on the answer, so a measured-lane run for the record was not worth its time. The census's RSS is recorded before the detail read is awaited, so an engine that exits during that wait keeps it as its exit row's peak. The process sample's detail read (state, start time, command line) runs only for session trees that have descendants, because their work holds feed the budget and the idle release every sample; the reap's and the MCP-status settle's synchronous read at the moment of signalling stays a whole-machine read, which is rare and fresh.

**Does not touch:** the budget's evaluation, which reads every sample; the reap's rules; what Session info shows beyond V3.

**Proves:** acceptance 3. Unit tests pin: sixty samples that each move the tree by under 2% of the last published value publish no status, and one at 2% does; a status change of any other field publishes at once; the budget's verdict over a sequence of samples is unchanged; the process sample's argument list. Groups: `e2e:supervisor-daemon`, `e2e:daemon-idle`, `e2e:daemon-idle-session-host`, `e2e:available`, `e2e:c12`.

### M1 — The load scene, the counted scene, the baseline and the diagnostics

**At its end:** acceptance 7 holds; Landing 1's before and after is in Outcomes; "What is known" carries readings in place of inferred sizes; each conditional milestone's entry reading is in Progress, or is marked pending with the head that will first produce it.

**Touches:** `test/support/latency-engine-stub.mjs` and `test/support/latency-engine.ts` (the load mode); new `test/fixtures/load/stream-profile.json`; new `test/support/load-transcript.ts` (the long-transcript generator); new `test/support/load.ts` (the sampler, the summary, the stop rule, the validity checks, the baseline constants and the counted ceilings) with its unit tests; new `test/support/heap-summary.ts` and `test/support/profile-summary.ts`; new `e2e/support/load-scene.ts` and `e2e/load.spec.ts`; new `scripts/load-compare.mjs`; `package.json` (the groups); `.github/workflows/gate.yml`, `.github/scripts/gate-plan.mjs`, `.github/scripts/gate-peer.sh`, `scripts/ci-gate.sh` and `scripts/ci-gate-peer.mjs`, each with its test.

**Interfaces:** consumes M0's probe. Exposes Interfaces §B.

**Decisions:**
- The scene, its windows, validity checks, profiles, metrics, stop rule and diagnostics are Design §1. The spec skips unless `MAWS_LOAD_PERF=1` (measured) or `MAWS_LOAD_COUNTS=1` (counted). A measured run asserts validity and nothing about a sampled value. A counted run asserts validity and `LOAD_COUNT_BUDGET`: for each counted bound of Acceptance, the target once the tree has reached it, and until then a ceiling at the count read at the first head that produces that count, recorded with that head. A count nothing produces yet (the pre-scan before M3, the holds gauges before M7) is pending and asserts nothing; it is never read as zero.
- The groups: `e2e:load-counts` (the counted scene); `e2e:load` (the measured scene once); `e2e:load-stress` (once at 20 sessions and 10 tabs, at Landing 3 only, for the slope from 10 to 20); `e2e:load-ab` (base, tested, base over the whole measured scene); `e2e:load-ab-idle` and `e2e:load-ab-stream` (the same over `settle` and the idle windows, or `settle` and the stream windows, for repeating a flagged window); `e2e:load-diag` (the diagnostics). All but the first are on `MEASURED_E2E`, with their minutes on `E2E_MINUTES`.
- `e2e:load-counts` is not measured and asserts no time. It runs on a macOS lane only: on a hosted macOS runner (`HOSTED_MAC_E2E`) if one trial there is green, since counts do not care how fast the runner is, and otherwise on the mini's ordinary e2e lane. It is never on `LINUX_E2E`: on Linux the recursive watch is the pruned watch tree and a hidden window is not macOS's, so the scene's git and hidden-window counts would describe another product.
- The retrospective comparison of Landing 1 pins its product revisions (Design §1): the spec takes the tested arm's product commit from `MAWS_LOAD_HEAD_PRODUCT` (or `LOAD_HEAD_PRODUCT`, As built), runs a build of that commit made apart from the driver, and refuses to run unless that build's checkout is exactly the commit; the summary records each arm's product commit and the driver's commit apart.
- The three `-ab` groups need a peer build. Today a group that takes a peer is on `PEER_E2E`, and the plan adds every such group to any run whose wire is a minor from its merge base. A two-hour measurement must never be added to someone's run that way, so the plan gains a second list, `PEER_NAMED_E2E`: a group on it gets the peer build when it is named in `--gates` and is never added by the plan. The exception `--peer-exact` makes for a named `PEER_E2E` group, a peer of the tree's own wire, extends to these. A peer is built today as `e2e:cross-build`'s groups build it, plain; the scene needs the harness build, so the group's build variant is passed from the plan through to `gate-peer.sh prepare`, and `e2e:cross-build`'s peer stays plain. The whole named path has an end-to-end test: naming `e2e:load-ab` with `--peer-exact` at an equal wire yields the trailers, a plan whose entry carries the peer and the harness variant, and a peer prepared with that variant; a run that does not name it never gets it.
- A peer without the probe (the base of Landing 1's comparison) is a valid base: the spec reads what is there and marks the rest unavailable. Its validity checks are the ones the outside can see (the stubs' counts files, the transcript files, the DOM).
- The stub's load mode keeps to the contract of Interfaces §B, wire and disk, and is exercised by a unit test that drives the stub alone and checks its frames and its transcript against that contract. Its counts are read per session at each window's edge and at teardown, on request, not only when a turn ends: a window can close mid-turn.
- Heap and profile summaries are computed by the spec process and only the summaries are kept; snapshots and profiles are deleted before upload.

*As built* (2026-12-02; what later milestones consume and the gaps M1 settled):
- The scene is `e2e/load.spec.ts` over `e2e/support/load-scene.ts` (launch, build, windows, one arm), `load-sampler.ts` (the outside readings), `load-page.ts` (the page's readings), `load-pages.ts` (the six pages, the WebSocket by the `ws` package already in the tree), `load-scratch.ts` (switches, the checkout, the probe's and the stubs' files) and `load-diag.ts`. The numbers are `test/support/load.ts`; the stop rule and the table are `scripts/load-compare.mjs`, which `load.ts` re-exports, so the script reads a summary alone with no TypeScript loader; the summary carries the baseline's spreads for it (`LoadSummary.baseline`).
- A comparison's pinned product. The gate passes no caller's environment to a job, so beside `MAWS_LOAD_HEAD_PRODUCT` the spec reads `LOAD_HEAD_PRODUCT` in `test/support/load.ts` (null: no pin), which the commit that sets up Landing 1's comparison sets to Landing 1's merge commit. (Round 1, superseding the diff of the driver's `src/` against the pin, which M1's own test-only line in the usage reader would always fail.) The tested arm runs the pinned commit's own build, made as the gate makes a peer (`gate-peer.sh prepare <pin> <dir> harness`, `prepareProduct` in `e2e/support/load-scratch.ts`, in a process group of its own killed whole after 18 minutes, so a hung fetch or install fails the run and its teardown runs), so its product is that commit exactly whatever the driver's `src/` holds; `productRefusal` runs in that build's checkout and the build's `HEAD` must be the pin. `MAWS_LOAD_AB=1` names an A/B/A; it refuses to run without `MAWS_E2E_PEER_ROOT`.
- The stop rule's floors are Design §1's, and one long task for the long tasks' count, the smallest step a count moves. A flag in the `floor` window repeats the whole scene, since no partial scene holds the floor.
- The idle time stays at its default. In the measured scene the sessions that never stream are released about 15 minutes after setup and the hidden browser tabs suspend after 10, inside `stream` and `stream.board`; that is Landing 1's behaviour and what its comparison is to show. The counted scene ends before either.
- The stubs' counts are a directory, one file per stub process (`<counts>/<session id>-<pid>.json`), since one wrapper serves every session and a resume starts a new process; the scene sums a session's files. `load:<profile>:<seconds>:noappend` plays the same workload with no transcript record (round 1: its tool files are written either way), for the *appends* diagnostic. A directive's images sit at its own k-th tool result, one in `imageEvery`, half a period in (`carriesImage`), so a replay carries them where it did whatever ran before it in the process; a `realistic` directive under ten tool results (about 250 s) carries none. The planner, `test/support/load-profile.mjs`, is the single statement of what a directive emits: the stub plays it and the frame-mix check counts against it. A counts request is acknowledged (round 2, replacing round 1's verified signal): the driver writes a new token to `<counts>/request`, which each stub polls every 200 ms and answers by rewriting its counts with the token as `ack`; each stub process carries its own `launch` id, in its starts-file line and its counts, and the driver waits for every launch the starts file lists to answer, by its `ack` or by its exit write (`exited`) (`unanswered` in `test/support/load.ts`). Nothing is keyed by pid and no process is signalled, so a released engine is never called missing and a reused pid answers for nothing. A launch silent for 10 s fails the run: its last counts are no reading of it.
- H0's parity is read over the whole run (the host's `frames.in.stream_event#<session>` at its last line against what the stub wrote), not per window: the probe's lines and the stubs' counts are taken at different moments of a window's edge. It is read once every directive has closed, the prompt asks have drained and two probe periods have passed, so it is exact: any difference is a miss (round 1). The counted scene's probe period is 1 s; the measured scene's 5 s.
- The counted budget's entries are keyed by reading and window (`status.out.unchanged` in `idle`; `h0.unmatched`, `h1`/`h2`/`h3.unshown-share` in `stream`; `files.list`, `spawn.git.status` and `spawn.git.other` per minute per visible root in `idle.panel-hidden`), all pending at M1: M0's are pending until the first counted run, the H4 entries until M3 adds the pre-scan and the counters that tell an unwanted batch apart (M3 adds them, M3's As-built; the first counted run at its head records them), and `holds.panel` until M7 adds the holds gauges. The counted run writes `counts.json` and prints each entry a reading has reached, so the recording commit is mechanical.
- The index's recorded transcript size is read from `index.sqlite` read-only (`node:sqlite`, as the spine fixture writes it), since no IPC carries it. The ClaudeUsage directory is the redacted fixture, so the usage poll has its real files to stat.
- Two of the five tabs are the resumed long transcripts, opened first while they are their project's newest rows (the sidebar lists eight sessions a project); the shown session's tab is opened last. The channel opens as a person opens it, from the project row's menu; it is a main tab, so it stays behind the session tabs. The board is opened at setup to count its 50 tasks, and again in `stream.board`.
- The windows (round 1). Each window's own state (panel hidden, board open, window hidden) is set before its clock. A stream window sends its streamers a directive the window's length (the shown, background and untabbed sessions `realistic`; in `stream.burst` the shown session's `burst` alone, as Design §1's table has it), and its clock starts when the stubs say all have started, so no window inherits a turn queued behind another. The stubs' counts are read three times apart (round 2): at the start edge before the directives are sent, first thing at the end edge, and once each directive has closed. `windowStreamCheck` holds them apart: the directives played are exactly those sent, each the profile and length sent; each started within 3 s before the clock and closed no more than 3 s before its end; at the end edge each had played its length but 3 s; the frames between the two edges are within 5% of the profile's for what had played by then; and each closed. The run-wide frame mix check is gone. The burst is checked in the shown session's own transcript view (the scroller beside its composer) and in its transcript file. Before the verdict the prompt asks drain, and every ask must be answered; a session with no counts or no recorded start fails, never reads as a life of zero.
- The counted scene reads counters only: no sampler, no forced GC, no frames, no long tasks, plain tab clicks. A build with the probe (the tested arm; a base that carries it) proves it in every recorded window (`probeCheck`): each role the window needs reported near both its edges (`probeGaps`: a line within two probe periods of its start and one within two before its end; `probeRolesOf`: `main`, `mawsd` and `engine-host`, the `floor` `main` alone, since it runs before any session), and the page's counters answered. A window with a gap reads every counted reading and every metric the processes' counters gave as null, never zero. The daemons' heap and loop delay are sampled readings, the measured scene's only. H1 and H2 keep their bytes (`h1.bytes#<s>`, `h2.bytes#<s>`, B/s). `status.out.unchanged` sums every session idle in the window, the streamers among them before their streams.
- A repeat (`MAWS_LOAD_WINDOWS`) records the windows it names and plays every window of the built scene before the last of them unrecorded (the `floor` only when named), so its windows see the scene aged as the whole scene's did (engine release, tab suspension). A single run's table says a void window's reason.
- Browser placement is read as main holds it (`__maws_browser.tab(id)`: visible, attached, owned by a pane): of the six, exactly the page placed at setup.
- The windows and one arm are `e2e/support/load-arm.ts`; `load-scene.ts` launches and builds.
- Trust (shake-out 1). The scene's checkout is a linked worktree, which the start guard trusts under its repository's root (`trustKeyOf`, `src/services/sessions/trust.ts`), so the scratch config's entry is written under that function's own key; an entry under the checkout's path answers every start `needs_trust`, ok and with no engine launched. Every `session.start` the scene makes is held to `starting` and throws its outcome otherwise.
- The resumed sessions' mode (shake-out 2). A record the index discovered from a transcript carries the index's default mode, `auto`, so its resume launches in `auto` and, on an initialize that reports another mode, sends the settings' fallback (`acceptEdits`) as `set_permission_mode`. The stub answers that control with the mode asked, as the engine does; before, it exited 70 on it and both resumed sessions sat `exited`. The scene's status wait names an exit's code, signal and reason.
- The file tabs' views (shake-out 3). Each file stays in the view it opens in, as the person has it; the scene presses no Source. The file the shown session keeps rewriting is the stub's Markdown (`load-scratch/<id8>.md`), drawn rendered (`[data-markdown-view]`), so its cost is the preview drawn again on each rewrite; the other is a code file (`src/shared/graph/ids.ts`), drawn in the editor, which the comment's gutter mark needs. The scene so carries both views' costs.
- The counted budget's first ceilings (`037356305`, the first green `e2e:load-counts` on a macOS lane). A per-minute reading is a whole count over a window a few milliseconds past its minute, so its ceiling is that whole count (29.97 listings a minute is 30). `h0.unmatched` (0) and `spawn.git.status` (5 a minute against 12) read at their targets and record them. `status.out.unchanged` (34) and the unshown shares (100 on H1 to H3: before M11 the three streamers' batches are the same) are ceilings. A count a periodic timer drives over a fixed window allows one tick of window phase over its ceiling (`allowance`, in the reading's units; `max` stays the count read): `files.list` 1 (the 2 s listing) and `spawn.git.other` 3 (one git pass's rev-parse, stash and config); `spawn.git.status` would allow 1 were its ceiling a read count rather than its target. Nothing else has an allowance. `status.out.unchanged` (read 9, 34 and 5 across that run's idle windows) depends on sampled values settling after setup; M3's counted run gives it a second reading.
- The *usage* diagnostic's test-only switch is one product line: the usage reader's stat tick reads nothing while main's global `__maws_e2eUsagePollOff` is true, honoured only under `MAWS_E2E=1` (`src/main/usage/claude-usage-reader.ts`). Design §1 calls for it; it is the only product change M1 makes.
- The *switch* diagnostic adds no timer to the renderer. A trace of the renderer over twenty switches, each bounded by two `performance.mark`s the scene's own click-to-paint sets, is refused unless it holds exactly twenty complete switches. Each main-thread event counts its own time (its span less its children's, clipped to the switch; a name of no part takes its nearest ancestor's part), giving script, style and layout, paint, other and the wait. Script is split by the V8 sampler's stacks in the same trace, innermost frame first, against `PHASES` in `test/support/load-trace.ts` (validation and copy, reduce and derive, the composer's remount, query refetches; measurement counted with layout), each sample counted only for the time it shares with the main thread's script time (round 2), and a switch whose samples cover under 90% of its script time has its phases and `scriptRestMs` withheld (null); markdown is the page timers' (`time.markdown.pass` and `time.highlight`); script no rule names stays `scriptRestMs`, so the rules' coverage shows. Each part's median is over the switches that have it; `largest` is the largest spent part's median, unknown (null) while any phase is withheld from every switch, and never the wait. The `session.events` round trip cannot be told apart from the wait in the trace, so it is a probe timed after each switch and reported apart (`roundTripProbe`: the median of the answered requests, with answered and failed counts); a refused result is never a time. The `PHASES` names are unverified until the first `e2e:load-diag`: a phase near zero beside a large `scriptRestMs` means they need names from that run's profile.
- The gate: `PEER_NAMED_E2E` lists `load-ab`, `load-ab-idle` and `load-ab-stream`. A group there takes the `Peer:` trailer's peer only when the run's gates name it (the plan never adds one, and no older run's held check holds one), with `peer_variant: harness`, which `gate-peer.sh prepare <sha> <dir> [plain|harness]` builds; for every other purpose it is the `MEASURED_E2E` group it also is. `ci-gate-peer.mjs` admits a named group a minor apart, or under `--peer-exact` at an equal wire; `--peer-exact <sha> --gates none` keeps its behaviour, pinned by a test. `load`, `load-stress` and `load-diag` are measured too; `load-counts` is a macOS lane's ordinary job. `E2E_MINUTES` covers each group's own test timeout (20 minutes of it for a pinned product's own build), its builds and the load rule's settle waits. `load-diag` turns on no `_PERF` switch (it asserts no time), so the contract test that every measured group turns one on names it as an exception.
- `scripts/load-compare.mjs` and `test/support/load-profile.mjs` use no `import.meta`: the spec imports them through Playwright's CommonJS transform. The profile's path is `join(TEST_FIXTURE_DIR, PROFILE_FIXTURE)`.
- The *owners* diagnostic is the retained-size form, by class, from each daemon's and main's snapshot through `scripts/heap-owners.mjs`; the release-one-owner contrast is not built. The *retention* replay's forty sessions are seeded transcripts of 256 KiB in eight folders of their own (five each, so each is among its project's first rows); its five minutes of burst are fifteen 20 s burst turns (round 2): the heap after GC is read before the first and after each drained turn (the stub closed it with exactly its planned frames, and the shown composer no longer offers Stop), each point paired with the deltas delivered by then, verified exact before the fit, since the renderer counts batches, not deltas, and only a drained edge pairs honestly. So the slope is what completed turns retain; if M4 needs what a live streaming row holds, the pairing is revisited then. The per-session slope starts after the last turn's result, and a session counts once its own view has hydrated (its tab selected, its composer shown, rows in main's transcript) and its tab has closed. Every diagnostic replay is held to what it sent (`replayState` in `test/support/load-diag-math.ts`): each directive started and closed after the replay's mark, is the one sent, and each session's stub moved exactly the planned frames of what it was sent (a session sent nothing plays nothing), or the diagnostic is refused. A contrast reads a process as unavailable (null, listed) when either side of any repeat lacks it, never as zero, and a phase with fewer than two outside readings is refused. The *appends* contrast is refused unless both halves moved the same stub counts (frames by kind, images, tool writes). The *timings* replays record their long tasks (count over 50 ms and total ms), M5b's reading. The *prices* are keyed by the probe's counted names (`spawn.git.<sub>`, `spawn.ps.all`, `spawn.ps.trees`, `spawn.ps`), a name folding several forms priced at the dearest, since the count cannot tell them apart; each form runs three timed loops of 20 (`/usr/bin/time` prints hundredths of a second), kept as median and range, and one failed run refuses the price. `spawn.ps.trees` and the start form price `ps -p 1`, a stand-in for the listed pids. The samples file records a failed reading as a fixed step name and a controlled code, never the error's text (DL-12).

**Does not touch:** product code beyond what M0 added; `PEER_E2E` and `e2e:cross-build`'s behaviour.

**Proves:** acceptance 7. Unit tests pin the stop rule (win, flagged, same, with each of the three tolerances in turn the greatest; which group repeats a flag in each window), the refusal of a comparison whose product differs from the pinned commit, a pending count asserting nothing, the summary's arithmetic and contract, each validity check failing on a fixture that breaks it, and the gate's named-peer path as above.

### M2 — The render-count gate

**At its end:** a unit test, in class 1a, mounts the shell's surfaces over the real stores, streams synthetic batches for three sessions, and fails if any surface commits more often than its recorded ceiling; a second test fails when a renderer file the React Compiler compiled at this head stops compiling.

**Touches:** new `test/support/render-count.tsx`; new `src/renderer/src/perf/render-count.test.tsx` (the `renderer-compiled` vitest project, since production runs the compiler); new `test/support/render-budget.ts`; new `src/renderer/src/perf/compiler-coverage.test.ts`.

**Interfaces:** consumes `collectCounts`. Exposes `RENDER_BUDGET` and its cases (Interfaces §D). M3 to M7 lower its ceilings to their targets.

**Decisions:** surfaces are wrapped in React's `Profiler` and a commit is counted when a surface's subtree rendered. Events come from `test/support/synth-transcript.ts`. The ceilings are the counts read at this milestone's head, so the test passes at that behaviour and fails on any increase. The compiler test compiles every file under `src/renderer/src` with the project's own compiler options and compares the set that bails out with a recorded list; a file on the list that M3 to M7 touch on the streaming path is made to compile, and the rest stay listed.

**Does not touch:** product code.

**Proves:** the gate passes at its own head and fails when a ceiling is lowered by one (shown once, in the milestone's report).

*As built* (2026-12-02, `396216137`, review rounds at `5eca9099b` and `bfd5d84ea`; what M3 to M7 consume and the gaps M2 settled):
- The whole app mounts (`App.tsx`), over a stand-in for main (`sceneMain` in `test/support/render-count.tsx`), so every store, connection and `session.eventBatch` listener is the product's own. The engine's side of a session (its status with the launch's facts, the catalogue, the models, the queue) is the widget suites' backend over the probe's fixtures; the rest are a scratch profile's answers. A command the page asks that main does not answer is refused and fails the gate's first case, since a surface reading a refusal would be counted in a state no person sees: a change that makes the page ask something new answers it there.
- Each surface is its component in a `Profiler` (`profiled`), installed by `vi.mock` of its module, so no product file changes: `sidebar` is `Sidebar`, `tabs` `TabStrip` (both panes' strips), `transcript` the transcript slot's `TranscriptSlot`, `composer` `Composer`, `channel` `ChannelView`, `cards` `FloatingSummary`, `panel` `PanelRegion`.
- The scene: one project, session A's tab in front of pane 0 with B's behind it, the project's channel in pane 1 (six entries), C with no tab and the newest of the project, the project expanded in the sidebar, the window at 1728×1080. The session cards are drawn only while the attended session has no tool beside it (`cardColumnShown`), so the cards and a panel tool are never on screen together: every case runs twice, first with the Files tool open for A (the owner's load), which reads every surface but the cards, then with it closed, which reads the cards. The gate's first test checks that each pass mounted what it counts.
- Frames: A's and B's histories are `synthesise({ turns: 4, streamLast: true })` up to the last answer, and each batch is one text delta of that answer; 150 batches of A play before the first case. A case is 100 frames a 16 ms frame apart (`SceneMain.frames`). A's frame is what main publishes for a streaming session: its batch, its `session.status` with `lastEventSeq` moved to the batch's last event, and every tenth frame its `session.digest` republished with the revision raised and the content unchanged, so the shell's and the cards' work on a stream is bounded; none of it changes what the person sees. B's frame is its batch alone, M3's case. Case C is `session.changed` (cause `facts`) moving C's `updatedAt` a second at a time; the record carries no transcript size, so the last-record time is what moves. "Covered" is the Projects page; "hidden" is `document.visibilityState` hidden with its `visibilitychange`. `session.events` answers the history and every batch `send` has delivered: the scene journals a batch as it publishes it, apart from the cursor that plans the frames, so a re-read mid-window cannot hand the page a delta before it is sent, and each streaming case checks before its first frame that the journal holds none of its window. The expected end (the last delta's time and text) is taken from the planned frames, not the journal.
- The window is the 100 frames and then a tail of 1 s of the clock (`TAIL_MS`), with the case's state still in force, so a commit a frame sets off late (a debounce, a deferred flush) is counted in the case rather than after it. For covered and hidden, the state is then undone and the next second's commits are the return, read apart: A's store and pane must have caught up, and each surface may commit once per instance on screen (`RETURN_ALLOWANCE`, Interfaces §D; two tab strips). It is an allowance, not a ceiling read at a head, because M7 lets a surface that held still draw its current state once on return, and today's surfaces commit little on return only because nothing holds still. `pass()` acts a frame at a time, so a second's deferred work is not merged into one commit.
- A case proves it ran its workload, apart from its ceilings, and is void otherwise (`invalid`, the case's test fails first on it): every send reached a listener; B's and A's 100 batches each reached the page; A's transcript entry's clock is at its last delta's time (`clock.at`); C's record holds its last `updatedAt`; A's pane draws the end of the streamed answer at the window's end (A); the cover or the hidden document held at every frame and tail step; every counted surface is mounted at the window's start and end; main's journal holds none of the window before it starts. The client readings are reported missing, never 0, when the probe counted no `session.eventBatch` arrival (`ipc.in`) over the case; within a counted window a single counter that never fired reads 0, which a ceiling, an upper bound, cannot tell from a saving, so M3 asserts its pre-scans exactly (M3, Proves). Each check was shown to fire by dropping the workload it guards (task 8's report, round 1).
- Determinism: the clock is fake from before the mount and moves one 16 ms frame per batch, so timers, debounces and ticking labels fire at the same points every run; the transcript's chunk and every grammar the answers fence are loaded before the clock is faked. Every run read the same counts: seven runs of this scene, in two time zones, on a machine whose load varied fourfold between them.
- The ceilings (`RENDER_BUDGET`, Interfaces §D) were read on `d6ccb4c76` (round 2's `bfd5d84ea` reads the same) and are recorded `since: 'd6ccb4c76'` (round 0's, on `396216137`, said `56a7a218c`). A target that no count of a whole surface can state (A's transcript: the streaming row and the follow control; C's sidebar: the appended session's own row) is written in words; the milestone that reaches it counts the parts. Case B's client readings are the probe's `ipc.*.session.eventBatch` counters over the case (`collectCounts`); `ipc.prescan` was pending until M3, which holds all three at their targets (M3's As-built).
- What this head commits over a case's window, for M3 to M7. A, shown, covered or hidden alike: the composer, the cards and the panel 100 each (once per frame: the status), the sidebar and the tab strips 10 each (once per digest), the channel 0, and the transcript 133 (112 covered, 127 hidden). In B, A's transcript 2 and nothing else, but 7 validations and 7 listener runs per batch (700 each). In C, the sidebar 100, the two tab strips 200, the channel 100 and the transcript 3. The return from covered: the sidebar 1, the tab strips 2, the transcript, cards and panel 1 each; from hidden, the transcript 1. Round 0's delta-only A read the cards, panel, sidebar and tabs at 0: the status and digest replay is what they spend on a stream.
- `MAWS_RENDER_COUNTS=<file>` writes the readings as JSON, for a milestone lowering its ceilings. The gate runs in `renderer-compiled` only (`COMPILED_ONLY_RENDERER_TESTS` in `vitest.config.ts`), with a 600 s limit on its mount and cases. `test/support/render-count.tsx` is typechecked by `tsconfig.web.json` and kept out of `tsconfig.node.json`.
- The compiler's coverage parses every renderer module but suites, their support and declarations, whatever its extension (the compiler takes a function by a `'use memo'` directive as well as by its name), through the transform `test/react-compiler.test.ts` also uses (`test/support/react-compiler.ts`: plugin-react's babel, the compiler with no options). It counts a file as refusing on any `CompileError`, `CompileSkip` or `PipelineError`, and holds the set exactly: a file newly refusing fails with the compiler's reasons, and a listed file that compiles whole must leave the list. On the streaming path the list holds `composer/Composer.tsx` (a `try` with no `catch`), `transcript/view/Transcript.tsx`, `transcript/surface/Rows.tsx` and `Tools.tsx`, and `transcript/view/rows/` `AnswerActions.tsx`, `Divider.tsx`, `parts.tsx`, `Subagent.tsx` and `PeerComposer.tsx`. It runs in the `renderer` project, under its own 300 s limit.

### M3 — One delivery per event; an unshown stream costs a pre-scan

**Expected win:** renderer listener runs per `session.eventBatch` from about 8 to 1; validations from about 8 to 0 for a batch nobody wants and 1 for one somebody wants.

**At its end:** acceptance 4's H4 half holds.

**Touches:** `src/renderer/src/ipc/client.ts`; every `session.eventBatch` subscription site under `src/renderer/src/` (fifteen at the parent pin: `ipc/events.ts`, `app/plugin-toasts.ts`, `engine-surface/`, `tools/maws/ask/connect.ts`, `tools/agents/client.ts`, `transcript/source/ipc.ts`, `composer/`, `side/card/delivered.ts`, `stores/store-diagnostics.ts`); an ESLint rule or a test that refuses a bare `on('session.eventBatch'` outside the client.

**Interfaces:** exposes `onSessionEvents` (Interfaces §E).

**Decisions:** Design §6. The pre-scan reads only `appSessionId` and each event's `kind` from the raw payload, and matching a declared session must give the same answer the listener's own comparison gives today for a remote machine's session (the lift). `store-diagnostics.ts` may keep an undeclared subscription: it is a diagnostics surface, and it is off in the scene.

**Does not touch:** the preload's bridge contract, main, any schema.

**Proves:** acceptance 4 (H4) in the counted scene and in `RENDER_BUDGET` case B, where `ipc.prescan` is asserted at exactly 100, one per batch, not under a ceiling: the probe's window reports a missing reading only when no batch arrived, so a pre-scan counter that never fired would read 0 and pass an upper bound. Tests pin: an invalid batch reaches no listener; a batch for session X reaches a listener that declared X and not one that declared Y; a kind-declared listener receives a batch holding that kind from any session exactly once; a batch of deltas alone for a session with no declared reader is validated zero times; two listeners of one event receive the same validated value. Groups: `e2e:transcript`, `e2e:requests`, `e2e:composer`, `e2e:side`, `e2e:to-human`, `e2e:agents`, `e2e:tools`, `e2e:widgets`, `e2e:local-latency-daemon`.

*As built* (2026-12-02, `1a4276f38`..`c558df0fe`; what M4 to M7 and the counted scene consume, and the gaps M3 settled):
- `onSessionEvents` is a method of `MawsBridge` (`src/shared/ipc/schema.ts`), beside `on`, whose name type now excludes `session.eventBatch`, so a bare subscription on the page's client does not compile; the ESLint rule `maws-ipc/one-delivery` refuses `.on('session.eventBatch'` on any bridge, the preload's included, under `src/renderer/` outside `ipc/client.ts` and tests. The interest type is `SessionEventsInterest`.
- The client keeps one bridge subscription per event name per bridge object, made at the name's first listener and released with its last. `bridge()` is read at each subscription, as before, so a test that swaps `window.maws` starts a fresh subscription on the new bridge. Every event, not only batches, is validated and lifted once and handed as one value to its listeners in subscription order. The listeners a payload reaches are those subscribed when it arrived, as Electron's emitter delivers: one that subscribes during a delivery hears the next payload, not this one, and one that unsubscribes during it still hears this one. A listener that throws is logged (`[ipc] a listener of <name> failed`) and the rest still run, where one throw used to end the emitter's loop.
- The pre-scan reads `appSessionId` and each event's `kind` from the raw batch, and matches a declared session against the address the lift would make, the machine the batch came from, `/`, the bare id, so a remote machine's session of the same bare id is told apart as the lift tells it. A batch the pre-scan cannot read is one the schema refuses: it goes on to validation, which logs and drops it as before. A batch no listener wants is dropped with no validation and no log.
- The delivered value (plain objects and arrays, all the way down) and its `from` are deep-frozen in a dev or test build (Vite's mode, read through a cast because the client also type-checks in the node project) and in every e2e launch, of any build, the harness's included: the preload exposes `window.__maws_freezeEvents` under `MAWS_E2E=1` (`src/preload/event-freeze.ts`, `freezesDelivered` in the client). The one exception is a sampled load scene, `e2e:load*` in its measured or diagnostic mode, whose launch sets `MAWS_LOAD_SAMPLED=1` (`e2e/support/load-scene.ts`): freezing every payload there would charge the tested arm work the base arm (a build with no freeze) does not do, and the *switch* diagnostic would count the freeze in its validation-and-copy part. The counted scene freezes, as every other launch does. A packaged app never freezes. Binary leaves are shared, not frozen: `pty.data`'s `Uint8Array` reaches the page registry's and the echo test's listeners as one buffer (a typed array with elements cannot be frozen, and terminal output is too hot to copy per listener); `terminal/synthetic-owners.test.ts` runs both real listeners on one buffer and finds its bytes unchanged.
- What each site declares: the transcript sources (`transcript/source/ipc.ts`, the session's and a child's) their session; `engine-surface/asks.ts` `plugin.ask`; `site.ts` `plugin.invalidate`; `panes.ts` `plugin.panes`; `SurfaceSite.tsx` its session and `plugin.scroll` (its loop already acted on scrolls alone); `focus.ts` its session and `plugin.focus`; `app/plugin-toasts.ts` `plugin.toast`; `tools/maws/ask/connect.ts` the three `maws.ask.*` kinds; `composer/resubmit-seam.ts` its session with `process.exited` and `boundary.rewind`; `composer/submit/human-prompt-delivery.ts` its session with `user.message` and `command.lifecycle`; `side/card/delivered.ts` the child with `queue.transition`; `ipc/events.ts`'s turns-seen `turn.started` and `turn.ended`, whose listener keeps its own test that the batch is another machine's (the interest names no machine, so a local session's turn batches, two a turn, are validated once and read nothing); the agents' work client its session (`AgentWorkClient.onEventBatch(appSessionId | null, listener)`, null the harness's every session); `stores/store-diagnostics.ts` nothing, every batch, as M3's Decisions allow.
- The page's counters: `ipc.in.<event>` now counts each payload once, where M0 counted each listener's bridge copy, so H4's payloads are payloads. `ipc.prescan.session.eventBatch` counts each pre-scan. For the counted scene, a batch of deltas alone (every event `assistant.block.delta`) counts `ipc.deltas.prescan#<session>`, and if validated `ipc.deltas.validate#<session>`, and per listener run `ipc.deltas.listener#<session>`; a batch carrying a `plugin.ask` counts `ipc.ask.batches` at its pre-scan, whatever any listener declared, and then `ipc.ask.once` if exactly one listener that declared `plugin.ask` ran on it, else `ipc.ask.not-once` (none: dropped, refused or filtered out; or several). All only while the probe is on.
- The render budget's `Ceiling` gains `exact`: the count must equal `max`. Case B's `ipc.prescan` is exact at 100, and `ipc.validate` and `ipc.listener` are at their target, 0, read at `1a4276f38`. Where M2 read 700 of each in case B, M3 reads 0; in case A, each of A's batches runs one listener, its transcript source's, 100 over the case.
- The counted scene's H4 readings (`countReadings`, over the `stream` window, counts): `h4.unwanted.validations` and `h4.unwanted.listeners` sum `ipc.deltas.validate` and `ipc.deltas.listener` over the unshown sessions, read only once every unshown session had a batch of deltas alone pre-scanned; `h4.asks.not-once` is `ipc.ask.not-once`, the prompt-ask batches whose declared listeners ran on them other than exactly once, counted per batch so a miss and a double never cancel, against a denominator (`ipc.ask.batches`) no declaration moves; `h4.unscanned` is the batches that arrived and were not pre-scanned. Each is null, never zero, when the page has no probe or nothing of its kind arrived. `LOAD_COUNT_BUDGET` lists the four, target 0 in `stream`, pending until the first `e2e:load-counts` that reaches them, which records each with its head. `attention.changed` is no batch: it is heard through `on`'s one delivery, which a unit test pins (validated once, each listener once, one value); the ask reading says nothing about it.
- Mac groups: Proves' list, and `e2e:remote` (another machine's turns and transcript through the declared turn kinds and the lifted address), `e2e:browser` (a plugin toast over a pane), the default group (`sessions.spec.ts`, `engine-replay.spec.ts`, `c3-stall.spec.ts` read batches), and `e2e:load-counts` on a macOS lane for the H4 entries.
- Test fakes: `test/support/fake-client.ts` exports `sessionEventsOver(on)`, a fake's `onSessionEvents` over its own `on` that filters as the client does on the page's form of a batch; the hand-made fakes take it. `side/card/CardThread.test.tsx`'s queued-reply case journals its batch before pushing it, as the host does: the delivery watch the release starts subscribes during that batch and, as in Electron, hears only the next, so it reads the row and its start from `session.events`.

### M4 — The transcript store notifies by key; what it retains is bounded

**Conditional**, each half on its own reading (Design §2).

**Expected win:** selector runs per batch from every transcript subscriber to the key's own; renderer heap growth of roughly 70 to 110 MB per streaming hour [I] bounded; detached transcripts held bounded at 16.

**Touches:** new `src/renderer/src/stores/keyed.ts`; `src/renderer/src/stores/transcript.ts` and its readers (43 files call `useTranscriptStore(`); `src/renderer/src/transcript/model/reduce.ts` (`seen`); `src/renderer/src/transcript/source/older.ts` (`held`); `src/renderer/src/transcript/source/ipc.ts` (the source cache).

**Interfaces:** exposes `createKeyed` and `useTranscriptEntry` (Interfaces §F); M7 consumes `createKeyed`.

**Decisions:** Design §6. The store's own `set({})` on detach, which exists so a selector reading `attached(key)` is asked again, becomes a notification of that key. An evicted key's kept reader state is what `attach` already passes as `restartUi`.

**Does not touch:** the store's public methods or their semantics; the hydration protocol.

**Proves:** tests pin that a write to key A runs no subscriber of key B (a count of zero), that a duplicate delta arriving after its block completed changes no row, that a rebuild from `held` without completed blocks' deltas derives the same rows, and that the seventeenth detached key drops the oldest's events and keeps its reader state. The retention replay's slope after against before (one `e2e:load-diag` run). Groups: M3's, plus `e2e:panel`.

### M5a — The streaming row highlights incrementally

**Expected win:** a streamed code block tokenized once per line, not once per delta per line: for a 150-line fence at 8 characters a delta, roughly 150 lines tokenized in place of tens of thousands.

**At its end:** acceptance 6's counted half holds.

**Touches:** `src/renderer/src/transcript/view/markdown/code-plugin.ts`; `src/renderer/src/transcript/view/markdown/streaming.ts` and `transcript/view/rows/AssistantText.tsx` for the whole-text passes; `transcript/model/reduce.ts` and `transcript/surface/Rows.tsx` for the open turn's re-render scope.

**Decisions:** Design §6. A stream's kept state is dropped when its block completes and its tokens are in the cache.

**Does not touch:** Streamdown's version or its plugin interface; themes; the diff view's highlighting; which thread tokenizes.

**Proves:** acceptance 6 (counted). Tests pin: incremental tokens equal whole-block tokens over a fixture of ten languages, including a block cut mid-line, a block whose language changes and a multi-line construct left open across deltas; an extension of a kept stream tokenizes only the lines after the last complete one (counted); the cache stays under its character bound when one block streams to 500 lines. Groups: `e2e:transcript`, `e2e:requests`, `e2e:to-human`, `e2e:local-latency-daemon`.

### M5b — Highlighting in a worker

**Conditional** (Design §2), read after M5a.

**Touches:** `src/renderer/src/transcript/view/markdown/code-plugin.ts`; a new worker module beside it; `src/main/csp.ts` if the policy does not yet allow a same-origin worker (this is the renderer's first Web Worker).

**Decisions:** Design §6. The worker must also load in the harness build, and in the `renderer-compiled` tests' environment the main-thread tokenizer may serve.

**Does not touch:** what M5a pinned: tokens, the cache's bound, the plugin's interface.

**Proves:** worker tokens equal main-thread tokens over M5a's fixture; a cache hit sends nothing to the worker (counted); the fallback answers when the worker is absent or silent for 4 s. The burst replay shows no long task over 50 ms in three replays. Groups: M5a's.

### M6 — Spike: finished markdown parsed once across remounts

**Question:** can a finished block's parse be reused across mounts of `src/renderer/src/transcript/view/markdown/Markdown.tsx` with byte-identical DOM, and does it move a tab switch?

**Build:** a prototype, labelled as one, behind a module-level switch that is off by default: a cache keyed by the options in force and the block's text, bounded at 500,000 source characters with no entry over a quarter of it, never holding a live (streaming) text.

**Observe:** the `outerHTML` of every assistant row across the transcript fixtures and a 300-reply synthetic transcript, cached against uncached; and, on one head, the *switch* diagnostic's markdown part and total with the switch off and with it on, twenty switches each between two tabs of 300 replies.

**Promote** if the DOM is identical everywhere and the on reading is better than the off reading by more than twice the off reading's spread: a following milestone, M6b, hardens it with tests pinning identity and the bound, and is added to Progress. **Discard** if Streamdown offers no seam short of re-implementing its static render, if any row differs, or if the two readings are within that spread: delete the prototype and write the finding here.

### M7 — The quiet shell: the sidebar, hidden surfaces and shared clocks

**Expected win:** sidebar commits per transcript append from one per append to 0; commits behind the board page, in a collapsed panel and in a hidden window to 0; directories listed for file tabs nobody shows to 0; the board page's re-render on an unchanged read gone.

**At its end:** acceptance 5's renderer half holds.

**Touches:** `src/renderer/src/stores/sessions.ts`; `src/renderer/src/sidebar/` (`Sidebar.tsx`, `SessionRow.tsx`); `src/renderer/src/channel/ChannelView.tsx`; new `src/renderer/src/app/shown.tsx`; `src/renderer/src/app/Shell.tsx` and `src/renderer/src/panel/PanelRegion.tsx` (where a surface becomes not shown); `src/renderer/src/transcript/surface/`; `src/renderer/src/tools/code/review/held-diffs.ts`; `src/renderer/src/tools/code/viewer/viewer-store.ts` and `tools/code/files/store.ts` (holds); `src/renderer/src/stores/git.ts` (the cards' read, and a holds gauge by owner); `src/renderer/src/stores/task-board.ts`; the row timers' users; renderer CSS.

**Interfaces:** consumes `createKeyed` if the sessions store's half is built (adding `keyed.ts` itself if M4's keyed half was cut). Exposes `useShown` (Interfaces §H) and the `git.holds.<owner>` and `files.holds.<owner>` gauges; M9 relies on unshown panel surfaces holding no watch.

**Decisions:** Design §6. `ChannelView` reads the same projection as the sidebar for the session fields it shows, so an append re-projects nothing. A surface returning to shown reads current state once and draws it; it does not replay what it missed. `session.setVisible` keeps reporting as today; `useShown` adds the document's and the covering page's state on the renderer side only. The composer and the cards are visible consumers and keep their watches.

**Does not touch:** which component is mounted where; the board's 4 s read while its page shows; any service.

**Proves:** acceptance 5 (renderer half); `RENDER_BUDGET` case C and the covered and hidden readings at target. Tests pin: an append to a session already first among its siblings changes no list identity; a change of title, pin, archive or project changes it; a hidden transcript surface commits nothing during batches and shows the latest rows on return; a file tab that is not shown holds no directory after the grace; an equal board read keeps `board`'s identity. Groups: `e2e:layout`, `e2e:panel`, `e2e:code`, `e2e:scm`, `e2e:settings`, `e2e:transcript`, and the default group (the board's and the shell's walks).

### M18 — The largest part of a tab switch

**Conditional** (Design §2).

**Touches:** by part: `src/renderer/src/transcript/view/Transcript.tsx` (the size and anchor snapshot); `src/renderer/src/ipc/query.ts` and the queries a switch fires again (the stale time).

**Decisions:** Design §6. The snapshot is keyed by transcript key and surface, holds measured sizes by row id, the anchor row and its offset, and is dropped when the key's rows are rebuilt from a different history.

**Does not touch:** the hydration protocol; whether a key with no holder starts over.

**Proves:** the *switch* diagnostic's part and total, on one head with the change switched off and on, twenty switches each. Tests pin: a remount seeded from a snapshot places the anchor row at its saved offset before any measurement; a snapshot of a rebuilt key is not used. Groups: `e2e:transcript`, `e2e:layout`, `e2e:panel`.

### M9 — Git, files and the usage reader follow signals

**Conditional**, each half on its own reading (Design §2).

**Expected win:** git spawns per minute at the owner's load from 100 to 300 [I] to under a quarter of the count the counted scene reads before it, with `rev-parse`, `stash list` and `remote` falling to about one a minute per root.

**At its end:** acceptance 5's service half holds.

**Touches:** `src/services/git/` (`watcher.ts`, `service.ts`, `runner.ts`), `src/services/files/` (`ignored.ts`, `watch.ts`), `src/shared/ipc/schema/git.ts`, `src/shared/ipc/wire.ts` with the regenerated manifest, `src/renderer/src/stores/git.ts`; `src/main/usage/claude-usage-reader.ts`.

**Decisions:** Design §7. #908's bound is kept and pinned by its existing tests. The prune a macOS event is checked against is the one the Linux watch tree already receives. The 60 s full pass is counted from the root's last full pass, whatever caused it.

**Does not touch:** `RECHECK_MS`, the watch's debounce, which surfaces hold a watch.

**Proves:** acceptance 5 (service half) in the counted scene, as spawns by command form. Tests pin: a re-read that finds the same status runs one git command; a differing status runs the full pass; a remote URL changed and a stash pushed in a linked worktree, with no status line moving and no event, are seen within 60 s; an event under an ignored directory starts no pass on macOS and one with no filename does; `git.diff` with `patch: false` answers the same `files` as with the patch; an older peer is never sent `patch`; the usage reader reads on a watch event and falls back to its interval when the watch errors. Groups: `e2e:code`, `e2e:scm`, `e2e:cross-build`.

### M11 — Stream cadence follows what is shown

**Conditional** (Design §2).

**Expected win:** on H1 to H3, messages per second per unshown streaming session from one per 16 ms of activity to at most four plus one per event that is not deferrable; mawsd's and main's CPU for those streams down with the message count [I].

**At its end:** acceptance 4's H1 to H3 half holds.

**Touches:** `src/engine-host/session-stream.ts`; where the engine host keeps each holder's interest.

**Interfaces:** consumes `host.interest`'s `shown` (M14).

**Decisions:** Design §8. The 250 ms window and the 256 KiB guard are constants beside the existing 16 ms. The existing 500-event and byte bounds on a batch still flush early.

**Does not touch:** which events exist, their ids, seqs or order; H0; the ring; the journal; `session.events`.

**Proves:** acceptance 4 (H1 to H3) in the counted scene. Tests pin: an unshown session's deltas flush at 250 ms; every request, lifecycle and notification kind flushes the pending batch at once and in order; a pending batch that reaches 256 KiB flushes at once; becoming shown flushes at once; a client that sends no `shown` gets 16 ms for all its interest. The *cadence* contrast after against before (one `e2e:load-diag` run), and `e2e:local-latency-daemon`'s delta-to-frame figures for a shown session within their own bound. Groups: `e2e:local-latency-daemon`, `e2e:transcript`, `e2e:remote`, `e2e:cross-build`, `e2e:desk-web`.

### M13 — The daemons' memory

**Conditional** per suspect (Design §2).

**Expected win:** whatever the readings place at the floor; K2's gap is about 780 MB on a real profile [M].

**Touches:** by suspect: `src/engine-host/session-stream.ts` (the ring), `src/engine-host/process-table.ts` (exited rows), `src/services/sessions/digest.ts` (`seen`), the `git.lsFiles` cache, `src/shared/host/idle-collect.ts` and `src/mawsd/daemon.ts`.

**Decisions:** Design §8. A range the byte cap drops is served from the journal exactly as an exited stream's older ranges are, so `session.events` answers the same events.

**Does not touch:** the follow, which is M12's.

**Proves:** the *owners* diagnostic after against before, each taken suspect's share gone (one `e2e:load-diag` run); P-mem for mawsd and the engine host in Landing 3's comparison; M17's second take for the real profile. Tests pin: a ring over its byte cap answers an older `afterSeq` from the journal with the same events. Groups: `e2e:supervisor-daemon`, `e2e:daemon-idle`, `e2e:daemon-idle-mawsd`, `e2e:daemon-idle-spine`, `e2e:transcript`.

### M12 — The engine host's per-frame work, the append chain and the follow

**Conditional** per item (Design §2). **After #940** is on master and merged in; its entry readings are taken then, with its counters and timing sites added first.

**Expected win:** `session.changed` per streaming session from one per append to at most one per 2 s; the engine host's attributed per-frame milliseconds down; a tabbed session's follow, 84 to 170 MB for a long transcript [M], released two minutes after it stops being shown.

**Touches:** `src/engine-host/session.ts`, `journal.ts`, `fs/service.ts`, `fs/summarize.ts`, `fs/follow.ts`; `src/services/index/sessions.ts`.

**Interfaces:** consumes `host.interest`'s `shown` (M14).

**Decisions:** Design §8. A trailing emit always fires, so the last append's size and time are never lost. Anything but size and last-record time moving emits at once.

**Does not touch:** the journal's row format; what a summary contains; the documents database.

**Proves:** in the counted scene, `session.changed` and `fs.sessionChanged` per streaming session per minute. Tests pin: appends in one second yield one summary and one trailing emit carrying the final size; a title change emits at once; rows of one loop turn are on disk before that turn's ack; a session that stops being shown has no follow after the grace and gets one again when shown. The attributed timings after against before (one `e2e:load-diag` run). Groups: `e2e:supervisor-daemon`, `e2e:available`, `e2e:lane-a`, `e2e:layout`, `e2e:transcript`, `e2e:cross-build`.

### M15 — Acceptance

Run the Acceptance section as written at the Landing 3 head: items 1 to 7 by their commands in Concrete Steps, item 8's comparison against the master commit the landing merges onto with `e2e:load-stress` once and M17's second take (with the owner's OK), item 9's whole Mac set. Write the before and after of every primary metric into Outcomes, open the tickets Design §9 names, and remove from "What is known" any inferred size the readings replaced.

### Concrete Steps

All from the worktree's root.

Class 1a and the pool, at every milestone's head, and once M1 exists the counted scene on a macOS lane:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:desk-web
    scripts/ci-gate.sh . --gates e2e:load-counts --runner macos

A milestone's e2e groups on the mini (its own list in place of these):

    scripts/ci-gate.sh . --gates e2e:supervisor-daemon,e2e:available --runner macos

The measured scene once (the baseline's two single runs):

    scripts/ci-gate.sh . --gates e2e:load --runner macos
    gh run download <run id> -n measured-e2e-load

The diagnostics (at M1; after #940; for an after-reading a milestone names):

    scripts/ci-gate.sh . --gates e2e:load-diag --runner macos
    gh run download <run id> -n measured-e2e-load-diag

A landing's comparison, base against tested against base:

    scripts/ci-gate.sh . --gates e2e:load-ab --runner macos --peer-exact <the master commit merged onto>
    gh run download <run id> -n measured-e2e-load-ab
    node scripts/load-compare.mjs test-results/load/summary.json

Expected, one line per metric, window and process, and nothing else on a clean run:

    load-compare  base <sha> (A1, A2)  head <sha> (B)  variant 10x5 profile 1 harness
    P-stream  stream         renderer     s/min   11.20  11.60   7.90  tol 0.55  win
    P-stream  stream         engine-host  s/min    2.10   2.02   2.07  tol 0.30  same
    P-mem     cool           tabs         MiB       690    684    118  tol 12    win

The numbers show the form, not a prediction. `flagged` means run that window again, once:

    scripts/ci-gate.sh . --gates e2e:load-ab-stream --runner macos --peer-exact <the same base>

and a second `flagged` there is a confirmed regression. A flag in `cool`, or on P-mem or P-heap, repeats `e2e:load-ab` whole. `void` names the validity check or the load reading that voided the window.

The render-count gate, locally while iterating (it runs in class 1a's unit job otherwise):

    pnpm exec vitest run --project renderer-compiled src/renderer/src/perf/render-count.test.tsx

The real-day reading, by the owner on their machine, with their OK:

    node scripts/load-day.mjs start        # writes the switch file, confirms every process reports; expires by itself within 26 hours
    node scripts/load-day.mjs outside      # one outside-only footprint snapshot by role; no probe needed
    node scripts/load-day.mjs summarize    # prints the summary, deletes snapshots and raw files

A landing:

    scripts/ci-gate.sh . --gates all --runner macos

then its comparison as above (Landing 3 adds `e2e:load-stress`), then doperpowers:review-code at xhigh on the landing's range, then the pull request.

### Interfaces and Dependencies

No new runtime library. Shiki, Streamdown, zustand and React's `Profiler` are already in the tree. A dev-only dependency may parse heap snapshots for `test/support/heap-summary.ts` if computing a dominator tree by hand proves larger than the rest of the diagnostics.

**§A. The probe** (`src/shared/perf/load-probe.ts`, M0).

    export type LoadProbeRole = 'main' | 'mawsd' | 'engine-host' | 'pty-host' | 'render-host';
    export type Counters = Record<string, { n: number; bytes: number | null }>;   // bytes null where only messages are counted
    export function startLoadProbe(role: LoadProbeRole): void;        // nothing unless switched on
    export function count(name: string, n?: number, bytes?: number): void;
    export function timed<T>(name: string, run: () => T): T;          // adds run's wall milliseconds to time.<name>; synchronous work only
    export function gauge(name: string, read: () => number): void;    // read at each sample
    export function observe(name: string, value: number): void;       // adds one observation to the histogram <name>, in doubling buckets
    export function collectCounts(): () => Counters;                  // counts in memory from now; the returned call stops and answers them (unit tests, the renderer)

Switches: `MAWS_LOAD_PROBE_DIR` (an absolute directory) and `MAWS_LOAD_PROBE_MS` (the period; 5000) for a test launch; or `<the profile's data directory>/load-probe.json`, `{ "dir": "<absolute directory>", "until": <ms since epoch, at most 26 hours ahead> }`. Each process appends to `<dir>/<role>-<pid>.jsonl` one line per period:

    { "at": <ms since epoch>, "role": "...", "pid": 0,
      "mem": { "rss": 0, "heapTotal": 0, "heapUsed": 0, "external": 0, "arrayBuffers": 0 },
      "loop": { "p50": 0, "p99": 0, "max": 0 },            // ms over the period, then reset
      "cpu": { "user": 0, "system": 0 },                    // microseconds, cumulative
      "counters": { "<name>": { "n": 0, "bytes": 0 } },     // cumulative
      "gauges": { "<name>": 0 },
      "hist": { "<name>": [0, 0, 0, 0, 0, 0, 0, 0, 0] } } // cumulative counts in buckets 1, 2, 3-4, 5-8, 9-16, 17-32, 33-64, 65-128, 129+

Main's line adds `"app"`: `app.getAppMetrics()` reduced to type, working set and CPU per process. The engine host's adds `"engines"`: for each live session in order of launch, the engine's own resident size and its children's, with no id; `"resumes"`: each resume completed in the period, as its milliseconds from start to ready and its transcript's size bucket; and the histogram `rows.active`, stream rows per active second across all sessions. mawsd's line adds, once a minute, `"machine"`: the memory-pressure level and the physical footprint of each MAWS process by role.

Request files, looked for on each tick and deleted when served: `<dir>/snapshot-request-<role>` makes that process write `<dir>/<role>-<pid>-<n>.heapsnapshot`; `<dir>/profile-request-<role>` makes it record 30 s of CPU profile into `<dir>/<role>-<pid>-<n>.cpuprofile`.

Counters, with where each is counted:

| Name | Where | Counts |
|---|---|---|
| `frames.in.<frame type>#<session>` | the engine host, per inbound engine frame (H0) | frames, bytes |
| `frames.delta.<subtype>` and `frames.ping` | the engine host, per content delta by subtype (`text_delta`, `input_json_delta`, `thinking_delta`) and per `ping` row, all sessions together | rows |
| `frames.large` | the engine host, per inbound frame over 256 KiB | frames, bytes |
| `socket.out.<event or command name>` and, for `session.eventBatch`, `#<session>` | `SocketPort.postMessage`, in the engine host (H1) and in mawsd (H2) | lines, bytes |
| `windows.out.<event name>` and `windows.out.events`, for `session.eventBatch` `#<session>` | main's `toWindows` (H3) | messages, events; bytes unavailable |
| `ipc.in.<event>`, `ipc.prescan.<event>`, `ipc.validate.<event>`, `ipc.listener.<event>` | the renderer's client (H4), in the page | payloads, pre-scans, validations, listener runs |
| `spawn.<binary>` and, for git, `spawn.git.<subcommand>`; `spawn.<binary>.ms` | the git runner, the board's CLI call, the process sample | spawns; wall milliseconds |
| `files.list` | the files watch | directories listed |
| `status.out#<session>` | the engine host, per status published | publications |
| `usage.readdir` | main's usage reader, per directory read | reads |

A `#<session>` suffix is the app session id in a test launch and the session's number in order of appearance under the switch file, so a real profile's files hold no id.

Timers (`time.<name>`, milliseconds summed, each around synchronous work): `store.notify`, `sessions.write`, `highlight`, `markdown.pass` in the renderer; `journal.write`, `status.sign`, `catalogue.clone` in the engine host. Work that awaits I/O is counted, not timed, and priced by a contrast: `usage.readdir` here, and the counter `fs.summarize` that M12 adds after #940.

Gauges: `timers` (active timers, from `process.getActiveResourcesInfo()`, Node-side roles), `views.loaded` (main: browser tab views with a page), `git.holds.<owner>` and `files.holds.<owner>` (the renderer, from M7), `sessions.live` and `follows` (the engine host).

**§B. The scene** (M1).

Groups: `e2e:load-counts`, `e2e:load`, `e2e:load-stress`, `e2e:load-ab`, `e2e:load-ab-idle`, `e2e:load-ab-stream`, `e2e:load-diag`. Switches, set by the package scripts: `MAWS_LOAD_COUNTS=1` or `MAWS_LOAD_PERF=1`; `MAWS_LOAD_WINDOWS` (a comma list of the window names recorded; default all; the built scene's earlier windows are played unrecorded); `MAWS_LOAD_SESSIONS` (10); `MAWS_LOAD_TABS` (5); `MAWS_LOAD_DIAG=1`; `MAWS_LOAD_AB=1` (an A/B/A over `MAWS_E2E_PEER_ROOT`); `MAWS_E2E_WINDOW_SIZE=1728x1080`. The pinned product: `MAWS_LOAD_HEAD_PRODUCT`, else `LOAD_HEAD_PRODUCT` in `test/support/load.ts`. Gate: `PEER_NAMED_E2E` in `gate.yml`.

*The stub's contract, wrapper.* The engine's environment is constructed by the host, so nothing reaches the stub from the app's environment: `writeLatencyEngine`'s options bake each switch into the wrapper script it writes, as they bake `MAWS_LATENCY_STUB_VERSION` today. Load mode adds `load: { profile: string; counts: string; noSamples: boolean }`, which become `MAWS_LATENCY_STUB_LOAD` (the profile file), `MAWS_LATENCY_STUB_COUNTS_FILE` (a directory: one counts file per stub process, `<session id>-<pid>.json`, beside the driver's `request` token file, which each stub polls every 200 ms and answers as the counts' `ack`, under its own `launch` id; the exit's write sets `exited`) and `MAWS_LATENCY_STUB_NO_SAMPLES`.

*The stub's contract, wire.* In load mode its `initialize` answer lists the capability `ui_surface_v1`, so the host attaches the surface. After a `ui_attach` whose `answers` include `ui_prompt_read`, it sends a `ui_prompt_read` control request every 30 s and counts the answers. A `user` message whose text is `load:<profile>:<seconds>` plays that profile for that long as the engine's own frames (`stream_event` rows for text, thinking and tool-input blocks with their starts and stops; `system` rows of subtype `thinking_tokens`; `ping`; the `assistant` message that closes each block run; a `user` message carrying each `tool_result`) and ends with a `result`. Any other `user` message is answered as the stub answers today. Frame shapes are the pinned engine's, as `spikes/protocol-probe/fixtures/` records them.

*The stub's contract, disk.* It appends each completed `assistant` and `user` message as a record to `$CLAUDE_CONFIG_DIR/projects/<the folder's slug>/<session id>.jsonl`, the scratch config directory the launch gives the engine, in the record shape `src/engine-host/fs/` reads. In a tool phase it writes the profile's file into the session's folder. It rewrites its counts file, one per process, on each new request token, at each `result` and when it exits: frames emitted by type, directives completed and under way, prompt asks sent and answered, transcript bytes written. The driver asks at every window's edge, once a window's directives close, and at teardown, by writing a new token; it waits for every launch its starts file lists to answer (its `ack`, or its exit write), keyed by launch id and never by pid, so a window that closes mid-turn is still read and no process is signalled (round 2).

*The summary's contract* (`test/support/load.ts`):

    export interface LoadSummary {
      variant: { sessions: number; tabs: number; profile: number; build: 'harness' };
      arms: Arm[];                                   // one for a single run; base, head, base for an A/B/A, in run order
      host: { at: number; load1: number }[];         // the machine's load every 30 s, the whole run
      baseline: { commit: string; spreads: Record<string, number> } | null;   // LOAD_BASELINE's spreads by `<window>/<metric>`, for load-compare; null while it is pending
    }
    export interface Arm {
      build: 'base' | 'head'; product: string; driver: string; order: number; probe: boolean;   // the product's commit and the scene's, apart; probe false: outside readings only
      validity: { check: string; ok: boolean; detail: string }[];
      windows: Record<string, WindowSummary>;        // by the window names of Design §1
    }
    export interface WindowSummary {
      valid: boolean; void: string[];                // why not, when not
      metrics: Record<string, { value: number | null; unit: string }>;   // null: unavailable in this arm
    }
    export const LOAD_BASELINE: { commit: string; runs: string[]; variant: LoadSummary['variant']; metrics: Record<string, { median: number; min: number; max: number; unit: string } | { pending: string }> } | { pending: string };   // pending: which milestone or run first produces it, the whole record until the mini reads it
    export const LOAD_COUNT_BUDGET: Record<string, { window: string; target: number } & ({ max: number; since: string; allowance?: number } | { pending: string })>;   // a ceiling with the head that first read it, or pending; never zero for a count nothing produces yet; a timer-driven count allows one tick of window phase (`allowance`), nothing else
    export function verdict(input: { a1: number; a2: number; b: number; better: 'lower' | 'higher'; baselineSpread: number; floor: number }): { verdict: 'win' | 'same' | 'flagged'; tolerance: number };   // scripts/load-compare.mjs's, re-exported

Output: `test-results/load/samples.jsonl`, `test-results/load/summary.json`, `test-results/load/counts.json` (the counted readings by window), `test-results/load/diag/*.json`. Window metrics are named `cpu.<process>` and `wakeups.<process>` (per minute), `mem.<process>` and `heap.<process>` (MiB), `loop.p99.<process>` (ms), `longtasks.count`, `longtasks.ms`, `frame.p95`, `switch.median`, and the counts of `countReadings`; the processes are `main`, `renderer`, `gpu`, `utility`, `mawsd`, `engine-host`, `pty-host`, `render-host`, `session-host`, with `maws` their sum and `tabs` and `stubs` apart. `scripts/load-compare.mjs <summary.json>` prints the table of Concrete Steps.

**§C. The day summary** (`scripts/load-day.mjs`, M17), every part of it rebuilt from M0's files, and a part whose source is missing marked unavailable: hours covered; per role, physical footprint and heap at each hour; engines live through the day, with each tree's engine and children sizes; stream rows per active second (median, p99 and maximum, from the histogram) and the mix by delta subtype and `ping`, for all sessions together; large frames per hour; spawns per minute by binary and git subcommand; resumes with their milliseconds and transcript size bucket; each daemon's heap by owner; `app` processes by type; the machine's memory-pressure level each minute. A counter kept both whole and per session is counted once (the whole series); cumulative values start again at a line whose `run` changed; a role's CPU per hour is null with no measured interval, beside the hours its intervals cover; an hour whose latest machine reading read no process says so, with its failed readings counted; the engines' mean is over the readings that read every tree, with that coverage beside it.

**§D. The render budget** (`test/support/render-budget.ts`, M2). Cases over 100 frames each and a second's tail (M2's As-built names what a frame carries), with the Sidebar, the tab strip, one pane's transcript of session A, its composer, a channel view, the session cards and the panel mounted (the cards and a panel tool are never drawn together, so each case runs once with the Files tool open and once with the cards, M2's As-built):

| Case | What happens | Target |
|---|---|---|
| A | session A streams, shown | commits in the streaming row's subtree and the follow control only; 0 in the Sidebar, tab strip, composer, channel, cards and panel |
| B | session B streams, in a background tab | 0 commits in every surface; per batch of deltas alone, 1 pre-scan, 0 validations, 0 listener runs |
| C | transcript appends (`session.changed` moving size and last-record time) for a session already first among its siblings | 0 commits in every surface but that session's own row |
| A, covered | case A with a page covering the main region | 0 commits in the main region and the panel |
| A, hidden | case A with the document hidden | 0 commits in every surface |

`RENDER_BUDGET[case][surface]` holds the current ceiling; a milestone that reaches a target writes the target in.

    export const SURFACES = ['sidebar', 'tabs', 'transcript', 'composer', 'channel', 'cards', 'panel'] as const;
    export const CLIENT_READINGS = ['ipc.prescan', 'ipc.validate', 'ipc.listener'] as const;   // session.eventBatch, over the case
    export const RENDER_CASES = ['A', 'B', 'C', 'A, covered', 'A, hidden'] as const;
    export type Ceiling = { target: number | string } & ({ max: number; since: string; exact?: true } | { pending: string });   // a target in words where no whole surface's count states it; `exact`: the count must equal `max` (M3)
    export const RENDER_BUDGET: Record<RenderCase, Partial<Record<Surface | ClientReading, Ceiling>>>;   // every surface in every case; the client readings in B
    export const RETURN_CASES = ['A, covered', 'A, hidden'] as const;
    export const RETURN_ALLOWANCE: Record<Surface, number>;   // the second after covered or hidden ends: one draw of the latest state per instance on screen; that A caught up is checked apart

A count above `max` fails; a count below it passes, and the milestone that brought it down writes it in with its own head (`MAWS_RENDER_COUNTS=<file>` writes every reading). A case that did not run its workload fails whatever its counts (M2's As-built), so a lower count is an improvement only when the case still ran.

**§E. Declared interest** (`src/renderer/src/ipc/client.ts`, M3; the method and its interest type are `MawsBridge`'s, `src/shared/ipc/schema.ts`).

    onSessionEvents(
      interest: { appSessionId?: AppSessionId; kinds?: readonly SessionEvent['kind'][] },
      listener: (batch: EventPayload<'session.eventBatch'>, from: { machine: MachineRef }) => void,
    ): () => void;

    export interface SessionEventsInterest { appSessionId?: AppSessionId; kinds?: readonly SessionEvent['kind'][] }
    on<N extends Exclude<EventName, 'session.eventBatch'>>(name: N, listener: (payload: EventPayload<N>, from: EventSource) => void): () => void;

A listener receives the whole validated batch when its declared session matches (or none is declared) and, where kinds are declared, the batch holds at least one of them. `on(name, listener)` keeps its signature for every other event, refuses `session.eventBatch` by its type, and shares one validation among its listeners. Every listener of a payload receives the same value, frozen in dev and test builds and in every e2e launch but a sampled load scene's (binary leaves shared, not frozen), and none may mutate it. The agents' work client's `onEventBatch` takes the session first (`null`: every session, the harness's).

**§F. Keyed stores** (`src/renderer/src/stores/keyed.ts`, M4 or M7).

    export function createKeyed<K, V>(): {
      get(key: K): V | undefined; set(key: K, value: V): void; delete(key: K): void;
      subscribe(key: K, listener: () => void): () => void; subscribeAll(listener: () => void): () => void;
    };
    export function useTranscriptEntry<T>(key: string, selector: (entry: TranscriptEntry | undefined) => T): T;   // stores/transcript.ts

**§G. `host.interest`** (M14) gains `shown?: AppSessionId[]` and `attended?: AppSessionId[]`, each a subset of `sessions`. `shown` absent: every session of the set is shown. `attended` absent: today's rule for this holder, whose whole interest holds its rows.

**§H. Shown** (`src/renderer/src/app/shown.tsx`, M7). `useShown(): boolean`, with a provider a surface's host sets to false when it covers or collapses what is under it; false whenever `document.hidden`.

**§I. Browser** (M8). `src/shared/browser/tab.ts` gains `BROWSER_IDLE_SUSPEND_MS = 600_000`.

## Outcomes & Retrospective

Written at each landing and closed at M15.

**Landing 1 (2026-12-02).** What lands: M0, the probe every process can report itself through, off unless switched on; M17's script, `scripts/load-day.mjs`, whose first take is the owner's to run; M16's spike, whose readings Design §3 carries and whose figures from the owner's own profile went to the owner alone; M8, browser tabs suspended after ten minutes placed in no pane; and M10, the idle heartbeats, with the budget's total under the same 2% rule (V3).

What does not: M14, engine release after idle time, is held (DL-43). It was built against a requirement, DL-19, that its own build found unmet outside this repository: only one of the four message sources resumes a released session. The rest of Landing 1 consumes nothing of it.

Against the purpose: Landing 1 removes idle work (M10's heartbeats) and the cost of browser tabs nobody is looking at (M8), and gives every later milestone its instrument (M0) and its real-day reading (M17). The memory a released engine frees waits with M14. What Landing 1 changed in numbers is read retrospectively, as the first thing M1's scene runs (DL-37).

Lessons:
- A requirement on another system's behaviour is checked when the spec is written, not when the milestone that depends on it is built. DL-19 required four message sources to resume a released session; three did not, which surfaced only at M14's build and held M14 out of the landing.
- Per-milestone reviews converged clean, and the landing's xhigh panel still found 30 items. A landing-level panel earns its cost; it is not a re-run of the milestone reviews.
- A measurement read on a loaded laptop is not a measurement: every timing in this landing was read on the mini, and the resume time read on the owner's profile is labelled for what it times (`initializeMs`, a lower bound).
