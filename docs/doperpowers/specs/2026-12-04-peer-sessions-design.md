# Peer sessions: a session's spawner and the sessions it spawned, beside its conversation (2026-12-04)

> **Status:** written for the owner's request of 2026-12-04. The four rulings under "What the owner ruled" are the owner's. Everything else is proposed by this document's writer and binds nothing until the independent review has run and the owner has answered "Open forks for the owner". No ticket is registered yet; the session that lands master registers it.
>
> **Root:** `docs/charter.md`. **Child:** none of C1 to C12; an owner's feature of its own, as the Task Board's and the question sheet's are. **Parent pin:** the charter's blob `bb80d05b532be16227920d9bcc4fdad3162c327a`, read at master `6b9e3b66a62975af3b1b118bb0f67b53db1410eb`. D-1 binds: the engine is driven, never patched. X2 gains one namespace, `peers.*`, additively; no other contract of X1 to X8 changes.
>
> **Written against:** MAWS `origin/master` at `6b9e3b66a`, and doperpowers `origin/main` at `2a55ec637` (sminos 1.78.0). Every statement below about what the code does was read there and names its file. Line numbers are those commits'.
>
> **Beside:** Fleet View (doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, approved 2026-12-03) is the whole-window view of the fleet by channel. This is the per-session view by spawn edge. Design §11 says how the two meet.

## Purpose

Sessions the owner runs do not work alone. One session spawns others through sminos to carry parts of its work, on the same Mac or on a cloud machine, and they message each other while the owner looks at one of them. Today MAWS shows a session's subagents in the Agents tool, and shows nothing of the sessions it spawned: to see what a spawned session is doing, the owner finds it in the sidebar by its name, if it is listed there at all, or goes to a terminal.

After this work, a session's side panel has a **Peers** tool beside Agents. It lists the session that spawned this one and the sessions this one spawned, with each one's name, what it works on and whether it is working, waiting or stopped. Choosing a row opens that session's conversation inside the panel, where the owner reads it as it streams and types to it; what they type arrives in that session as if typed into it. **Open in tab** makes it a full tab.

To see it working: in a session open in MAWS, ask it to run `sminos spawn helper - <<< "say hello and wait"`. Within a few seconds the Peers tool lists `helper` under Started. Choose it: its conversation opens in the panel. Type "what are you doing?" and watch it answer there.

## Progress

- [x] (2026-12-04) The owner asked for the feature and chose, from options the landing session offered, who is listed, where, how a peer opens and how input reaches it (R1 to R4).
- [x] (2026-12-04) The code of both repositories read for the questions the design had to answer ("What exists"), with one listing of the owner's fleet read for counts.
- [x] (2026-12-04) This document written and reread by its writer (execspec's step 2).
- [ ] The independent spec review and the buildability review of the execution section, run by the landing session.
- [ ] The owner's answers to "Open forks for the owner".
- [ ] S1: a spawn another machine asked for names its spawner's session (doperpowers).
- [ ] M0: the facts not yet observed.
- [ ] M1: the read: the model, the derivation, the spine's service and `peers.*`.
- [ ] M2: the Peers tool: the list and its states.
- [ ] M3: the drill-in and Open in tab.
- [ ] M4: waking a stopped thread of this Mac (built as F3 is answered).
- [ ] M5: acceptance on the owner's machines.

## Terms

- **sminos**: the plugin through which Claude Code sessions find, message and spawn each other. Its code is in the doperpowers repository (`sminos/skills/sminos/scripts/sminos.py` and the modules beside it); its command is `sminos`. MAWS already runs that command from its spine for the Task Board (`src/services/task-board/`).
- **Lane B, lane A.** A session MAWS itself launched and runs is lane B. Every other session is lane A: one a person opened in a terminal, or one sminos spawned in the background. MAWS reads a lane A session's transcript and drives it through the bridge sminos runs beside it (`docs/doperpowers/specs/2026-10-26-remote-layer-design.md` §3).
- **Member, thread, seat.** Every session that loads sminos is a *member* of the sminos project it works in, a lane B session included: MAWS's launch sets `SMNS_MEMBER` and `MAWS_LANE=B` (`src/engine-host/launch.ts:182-194`). A *thread* is a lane A session as sminos keeps it across its stops: sminos wakes it when a message arrives. A *seat* is a thread sminos spawned. A lane B session is a member and no thread: sminos never wakes it (`sminos.py:17706`, "its session is one MAWS reopens, which sminos never wakes").
- **Spawner, spawned.** `sminos spawn <alias> …` starts a seat. The session that ran it is the seat's spawner. sminos calls the two siblings ("a sibling, never a child", `sminos.py:16543-16548`): the spawner is recorded as provenance and has no authority over the seat.
- **Peer**: in this document, and in the tool, a session's spawner and the sessions it spawned (R1). Not its channel-mates, and not everyone it has messaged.
- **The shown session**: the session of the tab the side panel belongs to, `PanelToolContext.appSessionId` (`src/renderer/src/panel/tool.ts:24-26`).
- **Row**: one session as `sminos list --json` prints it (`member_json`, `sminos.py:4670-4699`).
- **Port**: the one object through which MAWS sends words to a session and stops its turn, chosen from the session's record and state, never by a component (`src/renderer/src/session/controls/controls-for.ts:1-13`).
- **Listed row**: another machine's session as that machine's endpoint signed it for this device (`RemoteRowSchema`, `src/shared/ipc/schema/org.ts:576-593`), kept in the renderer as `useSessions().listed`.
- **Endpoint, roster.** `mawsd` is the daemon each machine runs; its endpoint (`src/endpoint/`) is what other machines' apps reach. The roster is the set of machines this app holds a link to (`src/main/machines/remote/source.ts:1-8`).

## What the owner ruled

The request, 2026-12-04, in the owner's words:

> "let's also make one sminos connections to MAWS -- When a session spawns another peer sessions, coordinates with other sessions, whether that session is on Cloud Machine or other Mac, let's show "peer sessions" on the sidebar, like we show subagents, allow user to open it and interact with that sessions. ... so this is like "agents" panel on side but for peer sessions"

The owner then chose among options the landing session offered:

- **R1. Who is listed.** The sessions this session spawned, and the session that spawned it. Not its channel-mates, and not everyone it messaged.
- **R2. Where.** A separate "Peers" tool beside the Agents tool in the side panel. Not a section inside Agents, and not under the session's row in the left sidebar.
- **R3. Opening.** The peer's conversation opens inside the panel, as a subagent's drill-in does, where the owner can read it and type to it directly. An "Open in tab" button opens it as a full tab.
- **R4. Input.** What the owner types reaches the peer as if typed into it directly (the lane A send path), not as a sminos message.

## What exists

### In sminos: where the spawn edge is written

- **Only the spawned session records it.** A spawn writes two things, both about the new seat. Its `joined` event in the project's log carries `by`, the spawner's alias at that moment (`joined_fields`, `sminos.py:4780-4791`; set at `sminos.py:16207`). Its machine-held record (`$SMINOS_HOME/session-records/<session>.json`, `sminos_records.py:6-10`) carries `origin: {kind: "sminos-spawn", spawnerSession: <the spawner's session id>}` (`spawn_provenance`, `sminos.py:16488-16523`), and the `joined` publishes that origin once the record is final (`published_provenance`, `sminos.py:4896-4925`). Nothing is written about the spawner: "There is no host and no tree: `by` is the spawner, recorded as provenance and nothing more" (`sminos.py:4596-4602`).
- **A row carries both.** `member_json` gives each row `by`, `origin`, `former` (the session ids it continues, newest first), `thread`, `opened` (`spawned` or `human`), `kind`, `seat`, `machine`, `local`, `state`, `charge` (what it works on) and `status` (`sminos.py:4679-4687`). A row of this machine takes its origin from the record; a row of another machine takes it from the `joined` that machine published (`sminos.py:7443`).
- **`by` is a name, not an identity.** It is the alias the spawner held when it spawned. On the owner's fleet, 2 of 20 spawners have been renamed since, and `by` also holds other words (a moved session's reads `move`).
- **The audience rule.** A published `origin.spawnerSession` is written `null` when the spawner's audience does not contain the spawned session's own: "A spawner whose audience does not contain the session's own is named to no one" (`sminos.py:4916-4924`; `redact`, `sminos_audience.py:512-532`; MAWS's P5 O18 D4). The key stays, with the value null. MAWS's endpoint applies the same rule to what it relays and attests (`src/endpoint/rl10/log-relay.ts:448-459`, `src/endpoint/rl10/attest.ts:35-38`). `by` is published whatever the audience.
- **A spawn on another machine loses the id.** `sminos spawn … --on <vm>` runs only from a Mac and only onto a devcloud VM (`sminos_on.py:636-642`). The Mac sends the VM a request whose `by` holds the spawner's alias, short id, project, machine and whole session id (`route_back`, `sminos_on.py:713-732`). The VM keeps the session id only to check that the new seat can reach its spawner (`read_request`, `sminos_on.py:228-233`), then records the seat as a terminal's spawn: `origin: {kind: "sminos-spawn"}` with no `spawnerSession` (`sminos.py:16508`, `16522-16523`), and `by` the alias (`sminos.py:16199-16201`). So today a cloud seat's row names its spawner by alias alone.
- **Lists.** `sminos list --org --json` prints every row this machine can read: its own sessions, and every other machine's in each project the org's hub carries, from the copy of that project's log this machine follows (`cmd_list`, `sminos.py:20287-20318`; the help text, `sminos.py:229-239`). Under `--org` a local row leaves out the fields private to its machine, `controller` among them (`sminos.py:4689-4692`). A seat this machine retired stays a row, state `retired`; an ended session a person opened is a row only with `--all` (`sminos.py:20310`).
- **Stopping and waking.** A thread whose process ended stays a member, state `stopped`. `sminos resume <member> <msg>` records the message, wakes the session in the background and pushes the message; where the machine does not wake it, it says why and exits 4, and the message is delivered when a process of the session next runs (`sminos.py:69-76`). `sminos retire` ends a thread (`sminos.py:217-221`).
- **In flight, not on `origin/main`** (told by the UX wave's session on 2026-12-04; doperpowers ticket 711, MAWS ticket 974): when MAWS frees a session it runs, it will tell sminos (`sminos release <id>`); the session stays a member, shown stopped and released, and a message to it is held (exit 3, `held:lane`) until MAWS restarts it, then delivered once. `sminos retire` will refuse such a session.

### On the owner's fleet (read 2026-12-04 with `sminos list --org --all --json`; counts only)

- 1,394 rows, 390 of them other machines', across 15 machines.
- 20 of this Mac's seats carry `origin.spawnerSession`. All 20 resolve to a row in the same listing, and all 20 `joined` events in the logs carry it, so another machine's copy of the log names the spawner too. 7 of the 20 were spawned into a project other than their spawner's, so a session's peers are not all in its own project.
- No row of another machine carries `origin.spawnerSession`. The 13 seats of other machines that publish an origin of kind `sminos-spawn` publish it without the id: the cloud ones for the reason the code above gives, the rest spawned from a terminal with no session. Other machines' older seats publish no origin at all.
- Two live sessions MAWS runs (lane B) are members, and one of them has spawned a seat that is live. So a session MAWS runs can be a spawner, and its seat is sminos's own (`launch_env` drops `MAWS_LANE` for it, `sminos.py:14910-14938`).
- The listing without ended sessions (`sminos list --org --json`) is 145 rows and about 240 KB. It takes 3 to 8 seconds of wall time and about 1.5 seconds of CPU on a loaded development Mac.

### In MAWS: opening and driving a session MAWS does not run

- **On another machine.** A lane A session of a roster machine arrives as a listed row whose address is `<machine ref>/<engine session id>` (`src/renderer/src/lane-a/remote-session.ts:1-15`). It opens as a tab through the lane's registered opener (`openListed`, `src/renderer/src/sessions/remote-openers.ts:29-35`). Its transcript is drawn from that machine's plane, held while a view is mounted and released with the last one (`useRemoteTranscript`, `src/renderer/src/lane-a/remote-source.ts:103-136`). Typed words go out as the act `sminos.send`, which the far endpoint checks at the grade `converse` and hands to sminos, whose bridge puts them into the running process (`src/main/lane-a/remote.ts:507-559`; `src/endpoint/offers.ts:370-372`). A send is refused `no-bridge` unless this device has the session's transcript watched and the session's bridge is live (`liveFor`, `src/main/lane-a/remote.ts:229-238`).
- **On this Mac.** This Mac is not on its own roster (`src/main/machines/remote/source.ts:63`) and the app has no channel to its own endpoint (`src/endpoint/local-door.ts:3-6`). A terminal's or a background job's session here is instead an ordinary index record whose holder is `terminal` or `background_job`; MAWS drives it straight through its bridge's socket, `$SMINOS_HOME/bridge/<engine session id>.sock` (`src/services/lane-a/discovery.ts:1-7`), and the session's port is lane A's while that bridge is live (`portFor`, `src/renderer/src/session/controls/controls-for.ts:75-83`). So MAWS opens and drives a running lane A session of this Mac today, with no endpoint in the path.
- **A session of this Mac that nobody holds** (its process ended) gets lane B's port: a send to it resumes it under MAWS (`controls-for.ts:80-82`). For a sminos thread that changes what it is: once MAWS runs it, sminos no longer wakes it, and when MAWS later frees that process sminos ends the thread (`end_lane_b_seat`, `sminos.py:6022-6046`).
- **A cloud VM.** `mawsd` also runs on Linux (charter D-11), a devcloud VM enrolls as a certified machine (`src/main/org/edits.ts:15-17`; `defaultMachineName`, `src/endpoint/provision.ts:35-36`), and nothing on the lane A path is guarded to macOS. Read as code, a seat on a VM that runs an enrolled `mawsd` is a listed lane A row like any other machine's. The writer has not watched one open end to end; M0 does.
- **A machine that runs sminos and no `mawsd`** signs no listings, so none of its sessions is a listed row, and MAWS can open nothing of it.
- **Stopped, on another machine.** `resume`, `retire` and `stop` are not offered to another machine's app (`src/endpoint/offers.ts:358-359`). A stopped thread stays listed; one with no transcript left reads `gone` and its listing is withdrawn (`listingWithdrawn`, `src/endpoint/rl10/members.ts:149-156`).
- **A session the reader may not see.** A private session the reader does not own or share is in no listing (`src/endpoint/listings.ts:6-7`). One the reader may list and not view opens to "Your agents can message this session. You can't read it." (`src/renderer/src/sessions/share/copy.ts:172`), and its port is closed with whom to ask (`gated`, `controls-for.ts:61-73`).
- **Ids.** sminos keys a row by the engine's session id. A local record holds `engineSessionId` and, since board ticket 940, `continuedFrom`; the index finds a record by either (`getByEngineId`, `src/services/index/sessions.ts:393-398`). A `/clear` in a terminal session gives it a new engine id and so a new record in MAWS. A listed row's `session` is the engine id for lane A and MAWS's `appSessionId` for lane B (`org.ts:578`). The renderer has no lookup from an engine id to a session.
- **What the endpoint already holds.** sminos's daemon tells each machine's endpoint its members over RL10, each with `alias`, `lane`, `state` and `origin.spawnerSession` (`Member`, `src/endpoint/rl10/members.ts:107-129`). The endpoint uses the spawner only for the audience rule and drops alias and origin when it signs a listing: a listed row has no alias, no `by` and no origin (`apps/org-protocol/src/types.ts:123-131`).

### In MAWS: the Agents tool, and running sminos

- **A side tool** is a `PanelTool` registered with `registerPanelTool` (`src/renderer/src/panel/tool.ts:39-56`; the agent tools' in `src/renderer/src/tools/agents/index.ts:27-32`). The Agents tool is one single-instance, pinnable tool whose body is either its lists or one agent's drill-in, held in a small handle outside React that follows the shown session (`SubagentsHandle`, `src/renderer/src/tools/agents/subagents/SubagentsTool.tsx:50-148`). The "+" menu lists tools in `MENU_ORDER` (`src/renderer/src/panel/TabStrip.tsx:440`), and each has a `surface.<id>` action (`src/renderer/src/panel/SurfaceRow.tsx:175-179`; `src/shared/keymap/actions.ts:77`).
- **A session drawn outside its tab.** `TranscriptSlot` draws any session by its id, a local one from this Mac's reads and a listed lane A one from its machine's plane (`src/renderer/src/transcript/view/TranscriptSlot.tsx:91-113`). The comment card already mounts it in a small place with a reply field that sends through the session's port (`sendToSession`, `controls-for.ts:127-130`; `src/renderer/src/side/card/CardThread.tsx`). The card's rule is that one place draws a session with an input: it closes when a main tab of the thread opens (`CardThread.tsx:73-78`).
- **The spine runs sminos for the board.** `createTaskBoardService` (`src/services/task-board/service.ts:150`) runs the command with no shell, a bound on its output and its time (`runBoard`, `src/services/task-board/cli.ts:39-68`), from an environment with the parent session's variables removed (`boardEnvironment`, `cli.ts:22-26`; `PARENT_SESSION_VARIABLES`, `src/shared/host/session-variables.ts:6-21`). Reads are coalesced: one runs, at most one more waits (`service.ts:104-127`). The command is found by `locateCommand`: `MAWS_SMINOS_CLI`, else the installed plugin's `bin/sminos`, never the `PATH` (`src/services/sheet/locate.ts:65-75`). Under a test runner a sminos home under the real `~/.claude` is refused (`sminosHome`, `src/services/lane-a/discovery.ts:25-40`).

### Fleet View and the hosted store

Fleet View's FV2 (MAWS ticket 1017) makes threads and channels a kind of the hosted store: each machine uploads its sessions as `sminos list --here --json` gives them, and the app reads that copy through the store's H8 (Fleet View D12). Of the store, only the contracts are built (`apps/org-protocol/src/store*.ts`); nothing under `src/` reads or writes a store yet. FV2 waits for the store's engine (H2), and H8 is deliberately late.

## Design

### 1. What a peer is

For the shown session S, with `ids(S)` every session id S has had (§3):

- A row is **spawned by S** when its `origin.spawnerSession` is a string in `ids(S)`.
- **S's spawner** is the row whose session id, or one of whose `former` ids, equals the `origin.spawnerSession` of S's own row.

The edge is matched by session id and never by `by`. *Why:* `by` is the alias the spawner held at the time, and sessions are renamed and aliases repeat across projects; a wrong session listed as a peer is worse than a missing one. *Weighed and lost:* matching a cloud seat to its spawner by `by` where it publishes no id. It would show today's cloud seats one release sooner, and S1 gives every new one the id; a VM lives days.

`by` is used for one thing, as text. Where S is a seat (`opened` is `spawned`), its row has a `by`, and the session that spawned it is in no row this Mac can read (it ended, or the seat's row publishes no id), the tool says "Started by ‹by›" and offers nothing to open. On a row that is no seat, `by` names no spawner.

One level only: S's spawner and the sessions S spawned. Whether a spawned session's own spawned sessions show is F1.

### 2. Where the edge is read

**The app's own Mac reads it from its own sminos**, with one command: `sminos list --org --json`, run by the spine as the Task Board's commands are. That one listing holds the rows of this Mac, from their records, and the rows of every other machine in each project the hub carries, from the logs this Mac already follows. A pure function turns the rows into S's peers (§1).

This answers the three cases the owner named with one path and no new transport:

| the shown session | its peer | where the peer's row comes from |
|---|---|---|
| on this Mac | on this Mac | this Mac's record of it |
| on this Mac | on a cloud VM | the VM's `joined`, in this Mac's copy of the project's log (needs S1, §12) |
| on another Mac | on that Mac, or a VM it spawned on | that machine's `joined`, in this Mac's copy of the log |

*Why this and not the hosted store.* Fleet View's holder advised the store's threads kind for other machines, after FV2. The code gives a reason to start without it: the edge is already on this Mac for every project the hub carries, because a seat's `joined` publishes it (20 of 20 here), and a cross-machine spawn is refused unless the hub carries the project (`route_back`, `sminos_on.py:722-727`). So nothing the owner asked for waits on the store. What the store adds later is in §11.

*Why not the live link to each machine.* The link carries the peer's conversation and the owner's words (§6); it does not carry the edge. A listed row has no origin, and adding one changes a signed record every machine, the hub and every device read. Asking each machine's endpoint for its members' spawners would need a new call, a grade for it, and a fan-out to every machine for each shown session.

*Why not the endpoint's own member frames.* This Mac's `mawsd` holds each local member's spawner, live. But the app has no channel to its own endpoint, the frames cover this Mac's sessions only, and a second path beside the listing would have to agree with it.

**What it costs, and when it runs** is §4: the command is slow, so it is never on a short timer.

**What it does not cover**, each named where it is decided:
- a session of another Mac in a project the hub does not carry: no row reaches this Mac (§11, after FV2);
- a cloud seat spawned before S1: no id in its row (§1, §12);
- a cloud seat its VM filed in a project the VM's enrollment does not carry: sminos itself says of it "it will not be listed here" (`sminos_on.py:1099-1104`), and Peers lists what sminos lists;
- a peer on a machine that runs no `mawsd`: listed, and not openable (§8).

### 3. From a row to a session MAWS can open

`ids(S)`, formed in the renderer and completed by the derivation:

- a session of this Mac: its record's `engineSessionId` and every id in `continuedFrom`;
- a listed lane A session of another machine: the id in its address;
- another machine's lane B session: its record's `engineSessionId`, which main's remote lane B adapter keeps (`src/main/lane-b/remote-session.ts`);
- and, added by the derivation, the `former` ids of the row any of those names. A terminal session that ran `/clear` after spawning is a new record in MAWS, and sminos's `former` is what joins the two.

A peer's **target**, the id every MAWS surface addresses it by:

1. *A row of this Mac:* the spine asks the index for the record with that engine id (`getByEngineId`) and answers its `appSessionId`. A seat spawned seconds ago may not be indexed yet; its row then has no target and reads Starting until a later read finds one.
2. *A row of another machine:* the renderer looks for a listed lane A row whose address holds that session id. Session ids are unique, so no machine name is matched to a machine ref; the row's machine is named from the listing's ref when it has a target and from sminos's word when it has none.
3. *Otherwise none*, with why: its machine signs no listing this app holds (it runs no `mawsd`, or is not on the roster), or the row is another machine's lane B session, which a listing names by an id sminos does not know.

The third case's last half is a real gap: a seat on another Mac whose spawner is a session MAWS runs there shows "Started by ‹alias›" and cannot open it from the panel. It is the same join Fleet View's "Open in foreground" needs, and is closed where §11's field list asks.

### 4. When the listing is read

The spine keeps the last listing it read, with its time. Nothing is read while no window shows the Peers tool: a closed tool costs nothing.

While a window shows the tool for a session, a read is asked for:

- when the tool comes into view, and when the shown session changes under it;
- when the shown session's turn ends (a spawn happens inside a turn);
- when the stamp of `$SMINOS_HOME/session-records` moves, checked by a `stat` every 2 seconds: a spawn on this Mac writes a record there, so a local spawn shows within a few seconds without running the command to find out;
- and every 120 seconds, which is what brings another machine's news.

A read that is asked for while the kept listing is under 10 seconds old answers from it. Reads are coalesced as the board's are: one runs, at most one waits. Every window and every session is answered from the one kept listing.

*Why not a timer alone:* the command costs about 1.5 seconds of CPU. At one read a minute that is 2.5% of a core for as long as the tool is in view, above the floor the performance work holds every feature to (`docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`, "the floor"). The stamp makes the common case, a spawn on this Mac, cost a `stat`.

**A peer's state is not the listing's alone.** For a peer with a target, the row draws what MAWS already knows live: a local session's digest phase and its pending requests, a listed row's state. The listing's word is used for a peer with no target, with nothing claimed about its age beyond the read's time.

### 5. The Peers tool

A `PanelTool`, id `peers`, title "Peers", single-instance and pinnable, registered beside the agent tools, after Agents in the "+" menu's order and with a `surface.peers` action, so it is reached exactly as Agents is (R2). Like Agents it is one tab whose body is the list or one peer's conversation; Back is a change of state, not of tab.

The list, top to bottom:

- **Started by**: one row, S's spawner. Absent when S was not spawned by a session. In its place, one line, when the spawner is named to no one (§9) or is in no row (§1).
- **Started · N**: the sessions S spawned that have not ended, oldest first by the seat's creation time. Rows do not reorder as states change, so a row stays where the owner last saw it.
- **Ended · N**: the ones that ended, folded at first, newest first, ten and then Show more (F2).

A row is two lines (F4): the peer's alias; sminos's works-on line for it; its state as a word only where the word says something (Working, a waiting word, Stopped; nothing for idle, as the word cut's rule 1 has it); and its machine's name where that is not the shown session's machine. A peer with a request waiting on the person carries the waiting disc the Agents rows carry, from the same source (`selectPendingOf`).

Empty, the tool says so in words. Where the listing cannot be read (sminos is not installed, the command fails or runs past its bound), it says which, with a way to try again; it never shows an empty list for a list it could not read.

The side panel's tools may move under the Layers design (ticket 770): the owner said on 2026-11-29 that it is being reworked in another session. That may be out of date. This design places Peers by what the panel is today and depends on nothing but `registerPanelTool`.

### 6. The drill-in: reading and typing

Choosing a row with a target shows that session in the panel: Back, its name, its machine and state, Open in tab, its conversation, and an input.

**The conversation is the session's own transcript view**, `TranscriptSlot` with the peer's target, the view its tab would mount. It streams as the tab does, draws a waiting request with its card so it can be answered in place, and draws another machine's session from that machine's plane with no code of Peers' own. *Why the same view:* find (U3b-2, ticket 698) and every later transcript feature then reach a peer in the panel at no cost, and there is no second reading of a session to keep in step. The Agents drill-in's child source reads a subagent's file on this Mac and is not used here: a peer is a session, not a child.

**The input sends through the peer's port**, `sendToSession` with the peer's target: the path its tab's composer uses. For a running lane A session that is the bridge's delivery, on this Mac through the local driver and on another machine through `sminos.send`: the words arrive as a prompt typed into that session, with no sminos envelope (R4). While the peer's turn runs, a Stop beside the input is the port's interrupt. A refusal is shown in the port's own words, the draft kept.

The input is plain text. Attachments, slash commands, the model and the mode are the tab's: Open in tab is one click away.

**One case does not go through the port: a thread of this Mac that no process holds.** Its port would be lane B's, and a send would resume it under MAWS, which takes a thread away from sminos (What exists). The drill-in never does that. What it does instead is §8 and F3.

**One place draws a session with an input** (the comment card's rule). While a main tab of the peer is open in this window, the drill-in shows the conversation and, in place of its input, a line with Go to tab.

**What it holds, and for how long.** The drill-in mounts the peer's transcript only while the tool's tab is in view (`ctx.visible`) and showing that peer. Back, another tab of the panel, a collapsed panel or a closed tool unmounts it, which releases the watch of another machine's session and the store attachment of a local one, by the slot's own release. A peer drawn in the panel is counted by the transcript memory bounds as a tab's is (ticket 951). If the performance work's M12 lands its rule of holding a follow two minutes past the moment a session stops being shown, the drill-in takes that rule through the same helper; until then the release is immediate.

**It counts as on screen.** While it is drawn and in view, the peer is published as shown, by the seam the comment card uses for its thread, so a message read there is not left unread and attention navigation knows where it is drawn.

### 7. Open in tab

Open in tab opens the peer as the sidebar would: a local record through the layout's `openSession` in a new tab, a listed row through `openListed` with a new tab asked. The tab is the session's ordinary tab from then on, and by the tab strip's rule it is the tab, not the panel, that holds a session open.

A peer that MAWS runs and has released (after ticket 974) is restarted by the one path that starts a session MAWS runs, its own port's send. Peers never launches an engine itself, so it cannot start a second process for a session.

### 8. A peer that is stopped, released, ended or out of reach

| the peer | the row | opening it | typing to it |
|---|---|---|---|
| running, with a target | its state | its conversation, live | through its port (§6) |
| a thread of this Mac, stopped | Stopped | its conversation, from disk | F3. Proposed: the first message wakes it through sminos and it stays a seat (M4). Until M4, the input is closed and says so |
| a thread of another machine, stopped | Stopped | its conversation, as that machine serves it (M0 confirms) | closed: "Stopped on ‹machine›". Waking it from here is not offered by that machine's endpoint today; a follow-up |
| a session MAWS runs, released (after tickets 711 and 974) | Stopped | its conversation | through its own port, which restarts it by its one path. No retire is offered: sminos refuses it for a session MAWS runs |
| ended (retired, or gone) | under Ended (F2) | its conversation where one remains, read only | none |
| no target (§3) | its name and sminos's word for its state | not offered; the row says why | none |
| not indexed yet | Starting | not yet | not yet |

Peers offers no retire, no stop of a process and no purge for any peer. Ending a thread is Fleet View's act (its D12), with its own standing checks.

**The held message.** After ticket 711, a sminos message to a session MAWS has released is held and exits 3. Peers' input is not a sminos message: it goes through the port. The one sminos command Peers runs to deliver words is M4's wake, and it is run only for a thread, never for a session MAWS runs. So that exit can reach Peers only in a race, where a thread turned into a session MAWS runs between the read and the send. M4 treats it as what it is: the message is held and delivered when MAWS reopens the session, said in those words, not shown as a failure.

### 9. Who sees what

Peers shows what this Mac's sminos can read and opens what a machine's endpoint lets this device open. It adds no rule of its own.

- **A spawner named to no one.** Where S's row carries `origin.spawnerSession: null`, the tool shows one line and names nothing, `by` included (F5).
- **A spawned session this Mac may not read** is in no row here: its events never reach this Mac. The tool shows nothing of it and counts nothing, because it knows nothing.
- **A peer this device may list and not view** has a row. Opening it shows the endpoint's refusal in the words a tab shows, with whom to ask, and no input.
- **A peer this device may view and not converse with** opens and reads; a send is refused in the port's words.

### 10. What is not built here

- No act on a peer but words and Stop of its turn.
- No count of peers on the session's row in the sidebar, and no Peers card in the card column (F6).
- No peers of a subagent, and no peers in desk-web or on Fleet Web.
- No change to what a listed row carries.

### 11. Peers and Fleet View

Fleet View is the whole window, by channel, for every thread of the fleet, with the owner's acts on membership. Peers is one session's panel, by who spawned whom, with that session's conversation beside it. A thread shows in both. They meet at three points:

1. **One row, one reader.** Both read a session as sminos lists it, the same fields under the same names. Peers' model takes the row's names unchanged, so a row from the store's copy and a row from this Mac's command are one type.
2. **One derivation.** `derivePeers` is pure and lives in `src/shared/peers/`, so Fleet View's package can show a thread's spawner and its spawned sessions from the store's copy without a second rule.
3. **Open in foreground is Open in tab.** Both lead to the session's ordinary tab.

**What Peers reads before FV2, and after.** Before: this Mac's listing alone (§2), which covers this Mac, cloud seats and other Macs' sessions in hub projects. The other-Mac part is not held back for FV2, because the log copy already has it. After FV2 and H8: the store's thread records become a second source of rows for the same derivation, which adds the sessions of projects this Mac does not carry and gives another machine's lane B sessions their MAWS id. That is one seam, a source of rows, and a follow-up of this work; this document builds the first source.

**Fields Peers needs from the thread record** (for FV2's record, D12 of the Fleet View design, so that one record serves both):

| field | as `sminos list --json` names it | what Peers does with it |
|---|---|---|
| the session's id | `session` | the key every edge is matched on |
| the ids it continues | `former` | finds a spawner whose id changed after it spawned |
| the spawn edge | `origin.kind`, `origin.spawnerSession` | §1. Sent with the audience rule applied: a `--here` row's is the record's own, unredacted, so the machine nulls it before upload where the spawner's audience does not contain the session's |
| the spawner's name | `by` | text only, where the spawner is in no record |
| how it began | `kind`, `opened`, `thread` | a seat or a person's session; whether sminos wakes it (§6, §8) |
| when it was spawned | `seat.created` | the order of Started |
| its name and its work | `alias`, `charge`, `charge_age`, `status` | the row (D12 has these) |
| its state | `state`, `state_age`, and the released mark ticket 711 adds | the row, §8 |
| its machine | the uploading machine's ref | the target of another machine's row |
| its MAWS id, for a session MAWS runs | not in sminos: the endpoint's join of a lane B member to its `appSessionId` (`src/endpoint/rl10/members.ts:6-9`) | the target of another machine's lane B session, the gap §3 names |

### 12. The sminos change (S1)

One change, in doperpowers: **a spawn another machine asked for records its spawner's session.** Where the request names the spawner's whole session id, which every current Mac sends, the seat's record takes `origin: {kind: "sminos-spawn", spawnerSession: <that id>}`. Everything else of the record stays a terminal spawn's: its owners, its proofs and its inference are the VM's, and the spawner gains no standing over it. The seat's `joined` then publishes the origin under the rule that already governs it (`redact`), and every machine that reads the project's log, the spawner's Mac among them, lists the seat with its spawner's id.

*Why this field and not a new one:* `origin.spawnerSession` is already what a local spawn writes, what the audience rule already redacts, and what MAWS's wire already declares as a provenance reference (`apps/org-protocol/src/audience.ts:80`). A second field would need each of those again. *Why on the VM and not a note on the spawner's side:* a note by the spawner would be a new event and a new field of a row, where this is one more value in a field every reader already reads.

Nothing in MAWS reads a spawner as a grant: the endpoint uses it for the audience rule and the attestation alone, and takes an id it does not know as the whole org's (`log-relay.ts:448-452`). S1's own tests, and M5 on a real VM, confirm that a seat whose spawner is on another machine still relays and attests.

## Open forks for the owner

Each is a product or taste call. The recommendation is what the execution section builds unless the owner says otherwise.

- **F1. Do a spawned session's own spawned sessions show?** *Recommended: no.* The list is S's spawner and the sessions S spawned (R1 as worded). To go deeper, open a peer in a tab and read its own Peers. A tree would show an orchestrator's whole fleet in one panel, which is Fleet View's ground, and the owner's verdict there was "too dense". *The other way:* a disclosure on a row with spawned sessions of its own, as an Agents row has, one level at a time.
- **F2. Ended peers.** *Recommended: an Ended fold, closed at first, ten rows and then Show more; a row opens its conversation read only where one remains.* The Agents tool keeps Done the same way, and "which helpers did this session use" is asked after the fact. *The other way:* ended peers leave the list, as they leave `sminos list`; simpler, and what Fleet View's record does (it lapses when a session ends). An orchestrator that spawns throwaway seats all day would show a large count either way; the fold keeps it one line.
- **F3. Typing to a stopped peer of this Mac.** A stopped thread has no process to type into, so R4 cannot hold as worded. *Recommended: the input stays open and the first message wakes the thread through sminos (`sminos resume`), in the background, where it stays a seat sminos wakes; that first message arrives as a message from the person at this Mac, and everything after it is typed into the running session as R4 says.* *The other ways:* (b) resume it under MAWS, as its tab does today: it then answers in the panel as a session MAWS runs, and stops being a seat, so its spawner's later messages reach it only once tickets 711 and 974 land; (c) keep the input closed for a stopped peer, with "Stopped" and nothing else. M0 records exactly how a `resume` message reads on arrival, so the owner sees it before M4 is built.
- **F4. What a row shows.** *Recommended: the alias; under it, what it works on; a state word only for Working, waiting and Stopped; the machine's name only when it is not the shown session's.* These are the two facts the owner chose for Fleet View's thread row (its R19: the alias and what it works on), set on two lines because the side panel is narrow. Not shown: the project, elapsed time, the model, token counts.
- **F5. A spawner the owner may not see.** *Recommended: one quiet line, "Started by a session not shared with you", with nothing to open.* *The other way:* nothing at all, so the session reads as if a person had opened it. The line says only what the session's own record already says, that a session spawned it.
- **F6. A Peers card in the session's card column, and a count on the tool's icon.** *Recommended: neither now.* The owner asked for the panel. A card that appears while a spawned session works, as the Agents card does, is the natural next step and is cheap once the read exists; it is left as a follow-up so the first landing adds one surface, not two.
- **F7. The words.** *Proposed:* the tool "Peers"; the headings "Started by", "Started · N", "Ended · N"; the empty tool "No peer sessions"; the button "Open in tab". The full list is under Interfaces, "Copy". They follow the word cut's pattern and are the owner's to change.

## Acceptance

Each is a thing a person does and sees. 1 to 3 and 6 to 11 run on one Mac. 4 and 5 need the owner's machines and are M5's.

1. **A local spawn shows.** In a session open in MAWS with the Peers tool in view, have the session run `sminos spawn helper - <<< "say hello, then wait for me"`. Within 10 seconds `helper` is under Started, reading Working and then nothing once it idles. Open `helper` as a tab: its Peers tool shows the first session under Started by.
2. **Reading and typing in the panel.** Choose `helper` in the list. Its conversation is in the panel and streams. Type "what are you doing?" and send: the words appear in `helper`'s conversation as a prompt of the person's, with no sminos frame around them, in the panel and in a terminal attached to `helper` alike, and its answer streams in the panel.
3. **Open in tab.** Press Open in tab: a tab of `helper` opens. With that tab open, the panel's drill-in shows the conversation and "Go to tab" where its input was.
4. **A cloud peer.** From a session on a Mac, `sminos spawn far - --on <vm> <<< "say hello, then wait"`, on a VM whose sminos has S1. Within 2 minutes of the command's own line, `far` is under Started with the VM's name. It opens in the panel, and a typed message is answered there. On the Mac, `sminos list --org --json` shows `far`'s row with `origin.spawnerSession` equal to the Mac session's id.
5. **Another Mac's session.** In MAWS on one Mac, open a session of the other Mac that has spawned a seat there. Its Peers tool lists the seat; it opens, and a typed message is answered.
6. **Stopped.** Stop `helper`'s process and wait until `sminos list` reads it `stopped`. Its row reads Stopped; it opens to its conversation. With M4: a typed message wakes it, it answers in the panel, and `sminos list --json` still shows it with `kind` `seat` and the same `thread`. Before M4: the input is closed and says why.
7. **Ended.** `sminos retire helper`. At the next read it is under Ended and no longer under Started. It opens read only, with no input.
8. **A spawner named to no one.** With a listing in which the shown session's row carries `origin.spawnerSession: null` and a `by`, the tool shows F5's line, and the text of `by` appears nowhere in the window.
9. **A peer with no target.** With a listing in which a spawned row's session is in no record and no listed row, the row shows its name, its state and why it does not open, and has no way to open it.
10. **The listing cannot be read.** With `MAWS_SMINOS_CLI` naming a command that exits non-zero, the tool says the peers could not be read, with a way to try again, and shows no empty list.
11. **What it costs.** With no Peers tool in view in any window for five minutes, MAWS starts no `sminos list`. With the tool in view and nothing changing for five minutes, it starts at most three. With a drill-in open and then the panel collapsed, this window holds no watch of the peer unless a tab of it is open.
12. **A session MAWS runs, released** (when tickets 711 and 974 are on master; otherwise recorded as not yet checkable). A released peer reads Stopped; a message typed to it in the panel restarts it and is answered; one engine process of it runs, and no retire is offered.

## Execution

**Verification.** This document gets one independent spec review and, having more than one milestone, the `doperpowers:adversarial-reviewer` agent's buildability review of this section; the landing session runs both. The MAWS branch is reviewed at its end by doperpowers:review-code at the high rung: the work adds a way to send a person's words into sessions other than the one on screen, and a wrong target is not undone. S1's pull request is reviewed at the high rung in doperpowers, because it changes what a session's provenance says.

**Constraints that bind every milestone.**

- **D-1.** The engine is not patched. Nothing here changes the engine's wire.
- **X2.** `peers.*` is the only addition. Its commands are owned by `machine`, which the wire manifest carries, so M1 moves `WIRE_MINOR` once and regenerates the manifest and its fingerprint (`pnpm wire:manifest`); a later milestone that needs another shape says so under Interfaces and moves it again. Each command gets a `no-rule` row in `src/endpoint/by-effect.ts`: no other machine's app calls them.
- **MAWS writes nothing of sminos's itself.** It reads `sminos list` and, in M4, runs `sminos resume`. It parses no log and edits no file under `$SMINOS_HOME`; the one file fact it uses is a `stat` of the `session-records` directory, and a missing directory only means the stamp never moves.
- **The command is run as the board's is:** located by `locateCommand`, with no shell, with the parent session's variables removed, with a bound on its output (32 MiB) and its time (30 seconds), and never from the `PATH`.
- **No test reaches the owner's sminos.** Tests name a scripted command through `MAWS_SMINOS_CLI` and a scratch `SMINOS_HOME`; `sminosHome`'s guard stays.
- **The repository is public.** Fixture rows are written by hand or scrubbed: no alias, machine name, path, owner or text of a real session. No address, host name or email is committed.
- **Copy** follows `docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "The pattern"; the strings are under Interfaces. **Light theme, tokens only.** A bare ticket number after `#` in a renderer source file reads to the tokens guard as a colour: comments say "ticket 711".
- **Gates.** Each MAWS milestone ends green on `scripts/ci-gate.sh <worktree> --gates static,unit,probes`. A milestone that touches the renderer adds `e2e:desk-web`. Electron e2e groups run on the Mac lane through the dispatching session, never on the development MacBook, and so does a typecheck there. A failing check the base already shows is logged and not chased.
- **Order.** S1 is doperpowers' and starts at once; no MAWS milestone needs it before M5. M0 comes first in MAWS. M1, M2, M3 and M4 follow in order.

## Plan of Work

### S1 — A spawn another machine asked for names its spawner's session (doperpowers)

- **What exists at its end.** A seat spawned with `sminos spawn … --on <vm>` from a session is listed, on the VM and on every machine that carries its project, with `origin.spawnerSession` equal to the spawning session's id, unless the audience rule nulls it.
- **What it touches.** `sminos/skills/sminos/scripts/sminos.py` (`spawn_provenance`, `spawn_fresh`'s `asked` branch), `sminos_on.py` only if the request needs nothing new (it already carries `by.session`), sminos's tests, its SKILL.md where it describes what a spawned session records, and the plugin's version.
- **Interfaces.** Produces the row field M1's derivation reads; no new field, flag or event.
- **Decisions.** Design §12. A request without a whole session id (an older Mac's, or a spawn from a terminal with no session) records what it records today. The id is taken only as `read_request` already holds it: whole, and beginning with the request's short id.
- **What it does not touch.** The record's owners, proofs, principal and inference; the wake, the hold and the request's shape; `by`.
- **What it proves.** Acceptance 4's last sentence. Tests pin: a seat asked for with a session id publishes it; one asked for without publishes none; a private seat whose spawner's audience does not contain its own publishes null.

### M0 — The facts not yet observed (a spike; its deliverable is knowledge)

Five questions, each answered on real machines before the code that rests on it, with the verdict written into the section named.

1. *Does a cloud seat open and take typed words today?* On a devcloud VM running an enrolled `mawsd`, spawn a seat and open it from a Mac's MAWS as a tab. **Promote** (acceptance 4 stands) if it lists, streams and answers a typed message. **Otherwise** write what is missing under "What exists", reduce acceptance 4 to "listed, with why it does not open", and register the gap as a ticket.
2. *Does another Mac's seat reach this Mac with its spawner's id?* Spawn a seat from a session on the other Mac and read `sminos list --org --json` here. **Promote** if its row carries `origin.spawnerSession`. **Otherwise** find why its record was not final at its `joined` and add the repair to S1.
3. *Does a stopped thread of another machine read?* Open one from the sidebar. Write what its pane shows into §8's third row.
4. *How does a `sminos resume` message read on arrival, and what are its exits?* On a scratch thread of this Mac: the text as the woken session receives it, the exit and output when it wakes, when the machine does not wake it, and when the session is running. Written into F3 for the owner and into M4's Decisions.
5. *Does the stamp move?* Confirm that a spawn on this Mac changes the `stat` of `$SMINOS_HOME/session-records` (the directory's own times, or its newest entry's), and choose the stamp accordingly. **If nothing cheap moves**, §4's third trigger is dropped, the other three stand, and acceptance 1's bound becomes the end of the turn that spawned.

It also commits the fixture rows M1's tests read (`src/shared/peers/fixtures/`), written to the constraint on real names. It ships no product code.

### M1 — The read: the model, the derivation, the spine's service and `peers.*`

- **What exists at its end.** `peers.list`, asked with a session's ids, answers its spawner and its spawned sessions from this Mac's `sminos list --org --json`, each local peer with its `appSessionId`; `peers.changed` says when the kept listing differs from the one before. Nothing draws it yet.
- **What it touches.** `src/shared/peers/` (new: `model.ts`, `derive.ts`); `src/shared/ipc/schema/peers.ts` (new) and the schema's registry; `src/services/peers/` (new: the service, its watch, its registration) and `src/services/spine-root.ts`; `src/endpoint/by-effect.ts`; the wire manifest; `docs/charter.md` ("The charter's entry").
- **Interfaces.** Produces `SminosRow`, `Peer`, `PeersRead`, `derivePeers`, `peers.list`, `peers.changed`, `peers.watch` (Interfaces). Consumes `locateCommand`, the board's runner and environment helper (moved to a shared place rather than copied, if the move is small; otherwise imported from where they are), and the index's `getByEngineId`.
- **Decisions.** §1 to §4. The service reads nothing until its first `peers.list` or `peers.watch`. A row is validated as it is read and a row that does not parse is skipped, not fatal: sminos adds fields. A listing that is not a JSON array, a non-zero exit, a timeout and a missing command are the four failures, each answered as `ok: false` with its `why`; the kept listing is not served in place of a failed read. The `sessions` input is bounded at 16 ids. A row with no `session` (a vacant seat) is no peer.
- **What it does not touch.** The renderer; the endpoint's listings; the board's and the sheet's services beyond a shared helper.
- **What it proves.** Tests pin, over the fixture rows: a row is spawned by S only through `origin.spawnerSession`; an id in `former` finds the spawner; `null` gives `withheld`; a `by` with no id gives the spawner as text; a peer in another project is found; ended rows are marked; a renamed spawner is still found. The service: one command for many askers, none while unasked, each failure's `why`.

### M2 — The Peers tool: the list and its states

- **What exists at its end.** The Peers tool is in the "+" menu and the surfaces menu after Agents, and lists the shown session's peers with their states, live for the ones MAWS knows. Rows do not open yet.
- **What it touches.** `src/renderer/src/tools/peers/` (new: the tool and its handle, the list, the row, the store, the copy, the target lookup); the app's registration block where the agent tools register; `src/renderer/src/panel/TabStrip.tsx` (`MENU_ORDER`), `src/renderer/src/panel/SurfaceRow.tsx`, `src/shared/keymap/actions.ts`, `src/main/menu.ts` and `src/renderer/src/app/shell-actions.ts` for `surface.peers`.
- **Interfaces.** Consumes M1's. Produces `peersTool`, `PeersParams`, `targetOf`, `idsOf` (Interfaces).
- **Decisions.** §3's targets, §4's triggers, §5, §8's rows, §9. The handle is modelled on `SubagentsHandle`: its view state belongs to one session and resets when a pinned tab's session changes. The store keeps one read per shown session and re-asks on `peers.changed` only while the tool is in view. The tool stops its `peers.watch` when it leaves view.
- **What it does not touch.** The Agents tool; the session card column; the sidebar.
- **What it proves.** Acceptance 1, 7's first sentence, 8, 9, 10 and 11's first two sentences, with a scripted command. Tests pin: no input and no open for a row with no target; the order of Started; the fold; the row's state from MAWS's own state where it has one.

### M3 — The drill-in and Open in tab

- **What exists at its end.** A row opens the peer's conversation in the panel; the owner types to a running peer and stops its turn; Open in tab opens its tab.
- **What it touches.** `src/renderer/src/tools/peers/` (the drill-in and its input); the seam the comment card uses to publish a thread as shown, widened to take a peer if it does not already.
- **Interfaces.** Consumes `TranscriptSlot`, `sendToSession`, `sessionControls`, `useCantRead`, `openListed`, the layout's `openSession`.
- **Decisions.** §6, §7, §8. The send rule, in one place and in this order: no target, or ended, no input; a peer this device may not read (`useCantRead`, as the session's pane asks), the pane's words and no input; a thread of this Mac that no process holds (the record's holder is none and the row's `thread` is set), never the port (the input is closed until M4); a stopped peer of another machine, the input closed with its words; everything else, the port. The draft belongs to the peer it was typed to and survives Back, as the Agents drill-in's does. A send in flight is not sent twice; the quick reply's guard (`src/renderer/src/sidebar/QuickReply.tsx`) is the model.
- **What it does not touch.** The composer; the transcript view; the ports.
- **What it proves.** Acceptance 2, 3, 6 (before M4), 7's last sentence and 11's last sentence. Tests pin: a stopped thread of this Mac is never sent through lane B's port; the input yields to an open tab; the transcript is unmounted when the tool leaves view.

### M4 — Waking a stopped thread of this Mac

Built as F3 is answered. If the owner chooses (c), this milestone is dropped and §8's second row keeps the closed input. If (b), it is replaced by lifting M3's guard for a stopped thread, with the row saying that MAWS will run it.

- **What exists at its end.** Typing to a stopped thread of this Mac wakes it through sminos; it stays a seat; its answer streams in the panel, and what is typed next goes through its port.
- **What it touches.** `src/services/peers/` (the wake), `src/shared/ipc/schema/peers.ts` (`peers.wake`, with its own `WIRE_MINOR` move), `src/endpoint/by-effect.ts`, `src/renderer/src/tools/peers/` (the input's stopped state).
- **Interfaces.** Produces `peers.wake` (Interfaces).
- **Decisions.** The command is `sminos resume <session id> <text>`, the text an argument of a process started with no shell. Its outcomes, by M0's fourth answer: woken; held, with sminos's reason, where the machine does not wake it or the session is one MAWS runs (exit 3 after ticket 711), said as "delivered when it next runs" and never as an error; refused, with sminos's words. It is asked only for a row whose `thread` is set. One wake per peer at a time.
- **What it does not touch.** Another machine's threads; `sminos send`, `say`, `steer`.
- **What it proves.** Acceptance 6 with M4's half. Tests pin each outcome's words and that no wake is asked for a row with no `thread`.

### M5 — Acceptance on the owner's machines

Executes the acceptance section as written, 1 to 12, on a Mac build from the branch, with the other Mac and a VM for 4 and 5 once S1 is released. Each item's result is recorded under Progress with the build's commit; an item that cannot be checked yet (12) is recorded as such with what it waits for. The Electron groups a touched surface belongs to run on the Mac lane.

## Concrete Steps

Run from the worktree's root unless a step says otherwise.

- The gate, at each milestone's end: `scripts/ci-gate.sh . --gates static,unit,probes` (add `,e2e:desk-web` after M2 and M3). Expect `GREEN <run-url>`.
- One test file while iterating: `pnpm exec vitest run src/shared/peers/derive.test.ts`. Expect every case named under M1 to pass.
- After M1, `pnpm wire:manifest`, then commit the manifest and the fingerprint with the schema.
- A scripted sminos for a local run or a test: an executable that prints a fixture listing for `list --org --json` and exits 0, named by `MAWS_SMINOS_CLI` as an absolute path, with `SMINOS_HOME` a scratch directory.
- The real listing, to compare a row against the tool by hand: `sminos list --org --json | python3 -c "import json,sys; [print(r['alias'], r['state'], (r.get('origin') or {}).get('spawnerSession')) for r in json.load(sys.stdin) if r.get('kind') == 'seat']"`.
- Acceptance 1, by hand: in a session open in MAWS, send `Run: sminos spawn helper - <<< "say hello, then wait for me"`, with the Peers tool in view.
- Acceptance 11, counted: with the app running, `pgrep -fl "sminos.* list --org --json"` sampled once a second for five minutes shows no process while no Peers tool is in view.
- S1, in the doperpowers checkout: its test suite as that repository's contributing notes say, then, with a VM that has the new sminos, `sminos spawn far - --on <vm> <<< "wait"` from a session on a Mac and the listing line above.

## Interfaces and Dependencies

**`src/shared/peers/model.ts`**

```ts
/** The fields Peers reads of a `sminos list --json` row, under sminos's own names. Unknown fields are ignored. */
export interface SminosRow {
  session: string;                 // the engine's session id; a row without one is skipped
  alias: string;
  former: string[];                // the ids it continues, newest first
  kind: string | null;             // 'seat' | 'interactive' | 'bg'
  opened: string | null;           // 'spawned' | 'human'
  thread: string | null;           // set: a thread sminos wakes
  by: string;
  origin: { kind: string; spawnerSession?: string | null } | null;
  state: string;                   // busy | idle | waiting | stopped | gone | vacant | retired
  state_age: number | null;        // seconds
  machine: string;
  local: boolean;
  project: string | null;
  project_id: string | null;
  charge: string;                  // what it works on
  seat: { created?: string } | null;
}

export type PeerState = 'working' | 'idle' | 'waiting' | 'stopped' | 'ended';

export interface Peer {
  session: string;
  alias: string;
  worksOn: string;
  state: PeerState;                // busy, idle, waiting, stopped; retired and gone are ended
  machine: string;                 // sminos's name for it
  sameMachine: boolean;            // it runs on the shown session's machine
  local: boolean;                  // it runs on this Mac
  project: string | null;          // its project's name, when it is not the shown session's
  thread: boolean;
  created: string | null;          // the seat's creation time
  appSessionId: AppSessionId | null; // a row of this Mac the index holds; filled by the service, null from derivePeers
}

/** The spawner: a peer; `withheld` (named to no one); `named` (a `by` with no row to show); or none. */
export type Spawner = { kind: 'peer'; peer: Peer } | { kind: 'withheld' } | { kind: 'named'; alias: string } | null;

export type PeersRead =
  | { ok: true; readAt: string; spawner: Spawner; spawned: Peer[] }
  | { ok: false; why: 'not-installed' | 'failed' | 'timeout' | 'unreadable'; detail: string };
```

**`src/shared/peers/derive.ts`**

```ts
/** S's peers among `rows`. `ids`: every session id S has had, any order. Pure. */
export function derivePeers(rows: readonly SminosRow[], ids: readonly string[]): { spawner: Spawner; spawned: Peer[] };
```

`spawned` is in the order of `created`, oldest first, a row without one last, ended rows included and marked by their state.

**`src/shared/ipc/schema/peers.ts`** (X2, owner `machine`)

- `peers.list`: input `{ sessions: string[] }` (1 to 16 ids); output `PeersRead`.
- `peers.watch`: input `{ on: boolean }`; output void. A window says it has a Peers tool in view, or no longer has. The spine checks the stamp and keeps the interval of §4 only while some window's is on.
- `peers.changed`: an event with no body, to every window of this machine, when a read's listing differs from the kept one.
- `peers.wake` (M4): input `{ session: string; text: string }`; output `{ outcome: 'woken' | 'held' | 'refused'; words: string }`.

**`src/renderer/src/tools/peers/`**

- `peersTool: PanelTool<PeersHandle, PeersParams>`, id `'peers'`; `PeersParams = { session?: string; appSessionId?: AppSessionId }`, a peer to open and the session it belongs to, as `SubagentsParams` does.
- `idsOf(appSessionId): string[]`: §3's first three items.
- `targetOf(peer, listed): { appSessionId: AppSessionId } | { none: 'starting' | 'not-listed' }`: §3's targets.

**Used as they are:** `TranscriptSlot` (`src/renderer/src/transcript`), `sendToSession` and `sessionControls` (`src/renderer/src/session/controls/controls-for.ts`), `useCantRead` (`src/renderer/src/sessions/share/reader.ts`), `openListed` (`src/renderer/src/sessions/remote-openers.ts`), the layout store's `openSession`, `locateCommand` (`src/services/sheet/locate.ts`), `runBoard` and `boardEnvironment` (`src/services/task-board/cli.ts`), `index.sessions.getByEngineId`.

**Copy** (proposed, F7; the owner's to change):

| where | text |
|---|---|
| the tool, its tab and its menu rows | Peers |
| back, in the drill-in | ‹ Peers |
| headings | Started by · Started · N · Ended · N |
| a row's state | Working · Stopped · the waiting word its request has, as an Agents row's (nothing for idle) |
| the empty tool | No peer sessions |
| a spawner in no row | Started by ‹alias› |
| a spawner named to no one | Started by a session not shared with you |
| a row with no target | Can't open here: ‹machine› isn't connected to MAWS |
| a row not indexed yet | Starting |
| the listing could not be read | Peers could not be read · Try again (sminos's or the locator's reason under it) |
| the drill-in's button | Open in tab |
| the input | Message ‹alias› |
| the input, a stopped thread of this Mac (M4) | Message ‹alias› to wake it |
| the input's place, a stopped thread of this Mac before M4 | Stopped |
| the input's place, a stopped thread elsewhere | Stopped on ‹machine› |
| the input's place, a tab of it is open | Open in its tab · Go to tab |
| a held wake (M4) | Held: delivered when it next runs |

## The charter's entry

M1 appends to `docs/charter.md` §19:

> - 2026-12-04 (owner; `docs/doperpowers/specs/2026-12-04-peer-sessions-design.md`): a session's side panel gains a Peers tool beside Agents, listing the session that spawned it through sminos and the sessions it spawned, each opening in the panel to be read and typed to, with Open in tab. The edge is read from this machine's own `sminos list`; X2 gains `peers.*`, additively. Fleet View stays the fleet's view by channel; Peers is one session's.

## Open questions

Not the owner's; each is for the session named, before the milestone named.

1. **For the UX wave's session, before M2:** how will a row of `sminos list --json` say that a session MAWS runs is released (ticket 711)? §8 draws it Stopped from whatever that field is; today's rows have none.
2. **For the UX wave's session, before M3:** a stopped sminos thread opened as a tab takes lane B's port today, so typing there resumes it under MAWS. Is that meant to stay once tickets 711 and 974 land? Peers' drill-in does not do it (§6), which makes the panel and the tab differ for that one case until the tab's answer is known.
3. **For the UX wave's session, before M3:** find (ticket 698) reaches the drill-in through `TranscriptSlot`. Do the keys that move between panes need to know a second transcript can have focus in the side panel?
4. **For Fleet View's holder, before FV2's plan:** the field list in §11, with two points that are FV2's to settle: the audience rule applied to `origin.spawnerSession` before upload, and the MAWS id for a session MAWS runs.
5. **For Fleet View's holder, after FV2:** FV2's reader in `mawsd` and this spine service will each run `sminos list` on the same machine. Can FV2's reader keep this machine's current listing where the spine can read it, so that one of the two stops?
6. **For the landing session:** the Layers design (ticket 770) may move the side panel's tools. If it has, §5's placement follows it and nothing else changes.

## Decision Log

1. **2026-12-04, the owner.** R1 to R4, as quoted.
2. **2026-12-04, the edge is matched by session id, never by alias** (§1). On the owner's fleet 2 of 20 spawners had been renamed. Matching a cloud seat by `by` until S1 reaches every VM was weighed and lost.
3. **2026-12-04, the listing is read on the app's own Mac from its own sminos** (§2), against the advice to read other machines from the hosted store after FV2. The log copy already holds every edge a hub project has, and a cross-machine spawn needs a hub project. The store becomes a second source of rows later (§11), through the same derivation.
4. **2026-12-04, a sminos change is needed, and it is one** (§12): a spawn another machine asked for records its spawner's session in the field a local spawn already uses.
5. **2026-12-04, the drill-in is the session's own transcript view and its own port** (§6), not a view or a send path of Peers' own, so R4 holds by construction and find, memory bounds and refusals are the tab's.
6. **2026-12-04, Peers never resumes a stopped thread under MAWS** (§6, §8), because that takes a thread away from sminos. What it does instead is the owner's (F3).
7. **2026-12-04, the read is asked for, never timed alone** (§4): the command's cost on a short timer is above the performance work's floor.
8. **2026-12-04, the verification:** one spec review, a buildability review of the execution section, and the high rung for both branches.
9. **2026-12-04, advice taken from the UX wave's session:** the released state and its exit (§8), the release of a drill-in's transcript when it leaves view and M12's rule if it lands (§6), the transcript view as the drill-in's seam (§6), find through the same view (§6, Open question 3), and the note on the Layers design (§5).
10. **2026-12-04, advice taken from Fleet View's holder:** the board's way of running sminos from the spine (§2, Constraints), and the field list for FV2's record (§11). Not taken as given: reading this Mac with `--here` and other machines from the store. `--org` is read instead, for the reason in entry 3.

## Outcomes & Retrospective

Pending: written when the branch's review has closed.
