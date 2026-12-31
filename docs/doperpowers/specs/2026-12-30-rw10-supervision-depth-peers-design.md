# Supervision, depth and peer work across machines (2026-12-30)

> **Parent:** [One workstation across machines](2026-12-20-remote-workstation-design.md), child RW10. Uses X1 to X7; owns X8 to X11 below.
> Children dispatch by grain. Their commit of this document goes into the Tracking Map (`Base SHA`) at dispatch, and their pull requests cite this path and their id. Work in sminos lands in doperpowers under the same ids.

## Purpose

RW4 to RW9 made one remote conversation and one remote folder feel local: opening, reading, sending, stopping, working on files. A day's work is more than that. A person with sessions on several machines has to know which of them needs them, find a conversation from last week, read a very long one, look at what a background job printed, paste a picture, and trust that an agent asked on another machine got the question. Today each of these works for some sessions and quietly doesn't for others, most often for those started in a terminal. This child brings them to the level of the local app, or has the app say why not in words that are true.

## What the owner decided

- **[binding — the parent's]** The parent's "Owner decisions", its scope (Mac first; mobile, web and Fleet Web out) and "No attempt to grant a terminal bridge powers it lacks".
- **[binding — ruled 26 to 30 December]** Nothing goes out by itself after more than 5 s away, and nothing outlives the app but what was queued by a press.
- **[binding]** Another of the person's machines can be set up from this Mac: its skills, plugins, connectors and Claude Code settings (q12, 30 December: "Yes, change it from here"). That is G11.

## Parent-Level Acceptance

From a Mac, against another Mac and against a Linux host in turn, over the direct route and the relay, with app and terminal sessions on each. A session on the Mac in use shows nothing about a remote one:

1. An agent on the other machine asks for permission, asks a question and shows a plan, in sessions nobody has opened here. Each that such a session can raise is counted once, named by its kind, can be answered, and goes when it is answered anywhere. macOS announces it when it would announce the local twin, and stays quiet when it would for that. While a machine hasn't reported, nothing here says that nothing is needed.
2. The sidebar, Fleet and the hover card say of a remote session what they say of a local one: working, waiting, failed, finished and unread, when it last did something, and that agents or jobs still run in it.
3. A word said last week, in either kind of session on any machine that is up, is found and opened at that place, also when that session has ended since and no list has it any more. A machine that is slow or away doesn't hold back the others' results, and is named.
4. The longest conversations open, page, jump and search within the parent's targets, also far from their end.
5. A picture or a file reaches either kind of session. What a job or a tool printed can be read to its end, and a background job can be stopped where its machine can stop it.
6. A press acts on what was on the screen when it was pressed. An answer, a Stop or a dismissal for a process that has ended never starts or touches its successor.
7. An agent's message to a session on another machine has a known fate: waiting here, on that machine, in the conversation, answered, or refused with why. A stopped session is woken by its own owner on request. A session's whole life works from afar: seen, asked, spawned, opened, answered, paused, woken, retired. Spawning, asking and stopping don't wait behind each other.
8. With an older app, host or sminos on either side, what is safe today still works, and the rest is refused with why. That includes what an older app does today and this child finds unsafe.

At Recomposition the coordinator draws at least two paths no child was given.

## Grounding Baseline

Four surveys of master `719452d339` and doperpowers `b92a1cd3e` on 30 December, by reading; nothing was run. Their tables: [the ledger](../ledgers/2026-12-30-rw10-surveys.md). Children treat a row as a lead to be reproduced by a test first, not as a fact. What carries the cut:

- **A terminal session's items are dropped on the host.** The endpoint places every record of the machine's index as an app session (`src/endpoint/targets.ts`, `recordedPlacement`), and the roster gives a terminal session no rank under that lane (`src/endpoint/rl10/members.ts`, `peek`). So what its bridge asks (a permission, a question, a plan) isn't in the machine's attention feed, and conversation search leaves its text out without a word. The row still says "waiting", from the listing. RW8's proof saw that row, not the request. Question sheets of terminal sessions do cross. Its dialogs are raised nowhere, on the machine itself neither.
- **"Nothing needs you" is said too early.** For the first 10 s after start, and for up to 60 s after a link was lost, a machine that hasn't reported counts as quiet (`src/renderer/src/sidebar/unreported.test.tsx`, `src/shared/machine/link-phase.ts`).
- **A row knows little.** It carries state, title, owners and project (`src/main/org/rows.ts`), so an unopened session that finished isn't unread, and Fleet says "No subagents" while agents run.
- **A hit has no place.** Search answers with a session and a snippet, on this Mac too; an old message is reached by reading everything between.
- **A press can outlive its process.** `maws.ask.answer` and `session.stopTask` are not in `LIVE_ONLY` (`src/main/lane-b/remote.ts`), so with the launch gone they may start one.
- **What a job printed isn't offered at all** (`fs.readSpill` has no endpoint row), and Retry is shown. A terminal session takes no picture here, though its host would (`sminos.media`).
- **A message to another machine's session is reported as "recorded"** the moment it is written here; nothing tells its sender what became of it, but for the hub's own refusal of the upload. On the receiving side a daemon that ends between writing the message to the session and noting that it did writes it again.
- **An ended terminal session leaves the lists.** Its record goes a few days after it stopped, and the search window drops a hit that no list has. The conversation is still on its machine's disk.
- **Urgent peer calls queue behind a spawn**, for as long as the spawn takes (`src/endpoint/peer-relay.ts`).

## Design

**One cause, one repair.** Most gaps above come from four missing facts: which session an indexed record is, where in a conversation something is, how to name a large result, and what became of a message. Each is one contract with one owner here. A child that needs one consumes it and doesn't make its own.

**X8, which session a record is.** [binding — attention, search, summaries and drafts must agree on who may see a session] The host resolves an indexed record to the session that is really there: its kind, its holder, its launch, and the address the listing uses. A member's right is judged on that. The right is judged for what is sent, not only for the row it hangs on: a request, a summary or a snippet belongs to the engine session and the launch it came from. While a session moves to the background the row already points to the next one and its texts are still the last one's; so what can't be shown to be the reader's at that moment is withheld. Rights stricter than the session's (a sheet's keeper, a board task's owner) stay as they are. A viewer who may only list a session learns nothing new, and isn't told that something was withheld from them. The answer names the session as the roster does, so one session is never two rows.

**X9, a place in a conversation.** [binding — a search hit, a jump, Find and a notification lead to the same place] A public id of a message with the context it belongs to, and a bounded window around it that continues in both directions without a gap or a double. A rewind, a clear or a launch that begins another conversation makes a place say that it is gone, never lead elsewhere; a resume of the same conversation keeps it. Both kinds of session answer it; the two may do so by different means. No index checkpoint leaves the host.

*A conversation outlives its session.* X9 also names one that has ended and is in no list, for reading only. Its reader is who the machine can show to have owned it, or the owner of a machine that is theirs alone; a share that ended with the session doesn't come back. Reading wakes nothing and lists nothing. Where the machine can't tell, the search says that its older conversations aren't covered.

**X10, a result by reference.** [binding — large things must not need a wide path right] What a tool or a job produced, and what a person attaches, is named by its session and its row or its message, and read or sent in bounded parts under RW7's rules (X6). It is no path: a right to a session is no right to its disk.

**X11, a message's fate.** [binding — a sender that can't tell "never arrived" from "not answered yet" asks twice] For each recipient: kept here, on its machine, held or refused with why, handed to the session, in the conversation, answered. Each step is said on evidence, and missing evidence stays "not known". Nothing infers sleep from silence. It is a report about the message and gives nobody a view of the session. Agents' signed correspondence keeps its own rules of delivery: it isn't the person's queue, and its lifetime doesn't change here.

*What the sender may be told.* A machine that refuses a message because its session isn't the sender's to reach says nothing, on purpose: even an answer without content would confirm that it holds a hidden session (the ruling behind P5's message reach). X11 keeps that. Such a refusal, a session that doesn't exist and one that never answered read the same to the sender: "not known". What may be told is judged again each time it is told or asked for. The notice that exists today for the hub's refusal becomes part of X11, not a second voice beside it.

*Once in the conversation.* The receiving machine writes down that it is handing a message over before it does, and after an interruption looks in the conversation before it hands it over again. Where it can't look (an older sminos), the fate is "not known" and the message isn't sent anew by itself.

**A press belongs to what it was made on.** Every act on something with a life of its own (a request, a task, a turn, an ask) carries the launch it was shown under. It also carries which appearance of the request or turn it was, since the same process can ask again. The host refuses it when that is gone, before the first thing that has an effect. For an older app that first thing is an acquire of its own, said to be for a send, that starts the engine before the answer or the Stop arrives; and nothing in it tells the host which act it is for. So for an older app the host starts a session only after its own release of it, which happens only with no request open and no task running; stopped, crashed or cut off by a reboot, it says that a newer MAWS is needed and starts nothing. An older sminos stops whatever turn is running when the call arrives; there the app refuses the Stop it can't pin. Only a real Send wakes a session from any state but stopped by a person; that one asks for Resume & send (the parent's "In a conversation"). A setting or command for which this Mac too would start the engine (model, effort, mode, `/btw`, rewind, an MCP switch, Reload plugins) may wake a session elsewhere only when it was pressed on that conversation shown at rest, never one a person stopped; a rewind also names the point it was pressed on. What belongs to a launch never wakes. A press that wakes and sends is one operation under one id, which X11 describes and which can be asked about after a cut.

**Coverage is a fact of its own.** A count is of the machines that have reported. Quiet for the reader and complete for the machine are two things: a short drop needs no banner, but no sentence may claim more than is known. "No question waits" is only said when every machine that counts has said so; else the line names who hasn't.

**Wake is the owner's act.** A terminal session is woken by the sminos on its own machine, an app session by its MAWS. The app asks for it and is told what happened. It never starts a second writer, and "stopped on X" with no way on ends as a state. A person's press on a sleeping session is a live act with one owner (X5), for the tab and for Peers alike: if the wake fails, nothing stays behind that a later start would deliver, and the words are the person's again. sminos's own way, a message that waits for the next start, is right between agents and wrong here. A `halt` stays what sminos documents, whoever presses it: a pause that a message ends. After any other stop by a person, a person's press asks for Resume & send. Between agents nothing changes: a thread whose process ended is woken by a message however it ended, which is sminos's promise, and `retire` is what ends that.

**A limit is said once, truly.** A control that can't be there says which of these it is: the terminal's to do, not on this version, not your right, away. No Retry where a retry can't help. The four words come from one place (`src/shared/ipc/remote-unavailable.ts` today).

**What was weighed.** *One child per panel* was the first idea. It would build X8 three times and X10 four times. *Richer roster records* would give rows their facts without a new feed, but a roster is read by everyone in the project, and what a session is doing is not theirs. *A tab's full watch for every row* would do it with no host change, and costs a conversation's traffic for each. *Carrying terminal sessions' missing powers by taking them over into the app* breaks the owner's rule on ownership.

## Children

### G1 · Where you are needed — direct (MAWS)

- **Purpose.** Attention that is complete and honest for both kinds of session.
- **Acceptance.** Point 1 of the whole: permission, plan, question and an async ask in an unopened terminal session and an unopened app session, a dialog in the app's; the request itself, to be answered, not only a waiting row. Two at once in one session. Exactly one when the session is then opened. Answered here, at the machine and on another device; the badge, the jump key; macOS's notice under today's local rules, their silence for terminal prompts included. A session that moves to the background with a request open. A view-only and a list-only member see what they may and no more. A silent machine at start, a link lost, a feed that stalls alone. After wake, missing coverage is named within 2 s of the route's return; a new request shows within one round trip and 250 ms.
- **Delivers for the others.** X8 in the endpoint, landed first as its own pull request, and offered by a capability: today's app adds what it mirrors to what the feed says and would count twice.
- **Edges.** Blocks G3, G5, G6. **Contracts:** owns X8; X3, X4. Closes MAWS #605. **Required.**

### G2 · A press acts on what was shown — direct (MAWS)

- **Purpose.** Close the ways in which a late or stale press reaches another process than the one it was made on.
- **Acceptance.** For each act on a session: the launch ends between drawing and pressing, and between pressing and arriving, on both kinds, with a handoff to a background host among them. No start, no effect on the successor, and words that say what happened. An older app's stale answer never reaches a later launch, and starts one only where the host had itself released the session at rest since; its refused Send leaves the words with the person; a new app pins its Stop or refuses it on an older one. An app session that a person stopped asks for Resume & send, and a crash between the two is found again. For a terminal session the press is refused with why until G8 is there. Answering a request takes one exchange with the machine where it takes two today.
- **Delivers for the others.** The one contract for a press that wakes and sends, under X5, which G8 fills in for terminal sessions.
- **Edges.** Blocks G8. First, since a wrong effect costs most. **Contracts:** X4, X5. Bears on MAWS #943, #706. **Required.**

### G3 · What a row knows — direct (MAWS)

- **Purpose.** Follow a remote session without opening it.
- **Acceptance.** Point 2, for an unopened session of either kind, in the sidebar, Fleet, the hover card and Recent: failed, finished and unread, last activity as distinct from last issue, agents and jobs at work, its last words where the reader may view it, and a reply from there. Sorting and filters use the same facts as for local ones. A finished turn is announced as a local one is. "Unknown" is drawn as unknown. Cost: bytes and wakes for 50 rows at rest and at work, measured and bounded; no engine kept alive for it.
- **Also.** A member who may only list a machine is sent every folder's name and path there today, hidden ones too (`session.projects.list`, graded `list` and answered whole; found by RW11's H1). Such a reader gets the folders that hold a session they may list, by X8, and is not told that others were left out; who may start work there or owns the machine gets all, as today.
- **Edges.** Blocked by G1's X8. **Contracts:** X6, X8. **Required.**

### G4 · Long conversations — spec (MAWS, sminos)

- **Purpose.** Reach any place in any conversation without reading what lies between.
- **Acceptance.** Point 4: open, page back, jump to a message, Find, and return to the present while it goes on writing; 30 MB of dense and of ordinary text; both kinds, both routes; a rewind, a clear and a restart in between; a terminal session that ended and left every list, read without waking or listing it. No row twice or missing. Opening a long one meets the parent's target or the report says what stands in the way and what it would take.
- **Delivers for the others.** X9 on the host and in the client.
- **Edges.** Blocks G5. **Contracts:** owns X9; X4, X6. **Required.** Grain `spec`: it changes how two producers answer for history.

### G5 · Find it — direct (MAWS)

- **Purpose.** Search across all machines as one.
- **Acceptance.** Point 3: titles and text, both kinds, sessions that ended last week among them; a hit opens at its words, marked; results come as each machine answers and don't move the selection; a machine that is away, indexing, older or failed is named. A session the reader may only list gives no text away. A place that is gone says so.
- **Edges.** Blocked by G1's X8 and G4's X9. **Contracts:** X8, X9. **Required.**

### G6 · Results, pictures and files of any size — direct (MAWS, sminos where a part is missing)

- **Purpose.** Nothing is out of reach because it is large or because the session is a terminal's.
- **Acceptance.** Point 5: a job's output live and to its end, a cut-off tool result, an ended agent's long transcript, a picture over 4 MiB; pictures and PDFs into a terminal session, as many as it takes locally; a text file over 4 MiB saved, and a paste over 4 MiB into a terminal delivered or refused in words. Typing beside each stays within RW7's bound. A reference for one session reads nothing of another. A job's Stop where the machine offers it.
- **Edges.** After G1's X8. **Contracts:** owns X10; X5, X6, X7. **Required.** Reviewed at `high`: it is a new way to read and write across machines.

### G7 · What became of a message — spec (sminos, MAWS)

- **Purpose.** An agent, and the person reading along, know whether a message to another machine's session arrived.
- **Acceptance.** Point 7's first half: a recipient that is at work, idle, stopped, asleep, offline, on an older version, and refusing; the sender offline and restarted; the same message to several. The sender can ask for the fate later, and is told without asking when a message it was told had left turns out not to have arrived. MAWS shows the same steps on the sent message and in the reply line, and never says "Sent" for "written here". The receiving daemon is ended at each point of the handing over, and the conversation has the message once. A session the sender may not reach, one that was closed to them after the message left, and one that doesn't exist can't be told apart by any of it.
- **Edges.** Blocks G8's wake. **Contracts:** owns X11; X5. **Required.** Grain `spec`: two repositories and mixed versions for weeks.

### G8 · Wake, start and stop from afar — direct (sminos, MAWS)

- **Purpose.** Act on another machine's sessions with a recoverable answer.
- **Acceptance.** Point 7's second half, as one life over the real route: a session is seen where it appears, spawned, opened in MAWS, asked, answers, is paused, woken and retired, with another call in progress beside each step and answers lost on the way. A stopped terminal session is woken from Peers and from its tab with the message that wakes it, by its own sminos, as one operation; one a person stopped only by Resume & send; what kept it from starting is said (folder gone, history gone, a mode that asks, a failed start). A stop or a query during a spawn answers within its own bound. After a lost answer the same operation is asked about, never made again. A spawned session's row is there, pending, from the answer on, and opens in MAWS when it is ready. Restart and update of either daemon in the middle; both upgrade directions. The old findings (doperpowers #801, #802) are measured again on today's build, on a Linux VM.
- **Edges.** Blocked by G2 for a person's press and G7 for an agent's message. **Contracts:** X4, X5, X11. Closes MAWS #1092. Uses the peer actors RW2 left (`test/support/rw/peer-*`). **Required.**

### G9 · The terminal session in the app's composer and panels — direct (MAWS, sminos for one)

- **Purpose.** What the app does for a session and needs no power of the terminal's works for a terminal session too.
- **Acceptance.** `@` files and the branch in the composer; a draft that survives a restart and a second device, with the parent's rule on two versions; the chooser for a file outside the folder and Open a copy here; Review's last turn; Dismiss of an async question. Each with a test through the endpoint, for a reader who may and one who may not.
- **Edges.** After G1's X8. **Contracts:** X4, X5, X7, X8. **Required.**

### G10 · The app session's further controls — decomposing (MAWS)

- **Purpose.** Every control of a local app session is there for a remote one, or says truly why not.
- **Intent.** The survey's rows, sorted by what they need from the host, since each kind has its own right and its own life: acts on a child agent and side threads; commands and modes (a plan's other ways out, `!`, `#`, further folders, fast, reloading skills); sign-in to a server added later; pictures and files on question sheets and hosted tasks. Approve never comes to mean manage. Cut when G2 and G6 have landed, with one list that shows for every row of the survey which child closed it, or the true limit and its words.
- **Edges.** After G2 and G6. **Contracts:** X4, X5, X10. Bears on MAWS #686, #709, #862, #903. **Required.**

### G11 · Another machine's setup — decomposing

- **Purpose.** Skills, plugins, connectors and engine settings of a machine the person owns, seen and changed from here.
- **Edges.** After G10, and RW11's H1 for the page it starts from. **Required** since the owner's answer; G12's proof may run before it and G11 then proves itself. Its machine is chosen as in RW11's page of a machine.

### G13 · An opening that doesn't grow with the conversation — direct (MAWS)

- **Purpose.** Opening a session on another machine takes the same time however long it has run.
- **Why.** Measured by G4 on hosted Macs, 100 Mbit/s and 40 ms, 20 samples a cell, press to newest work on screen, median: 3 MB of ordinary work 330 ms direct and 368 by relay; 30 MB 837 and 1082; 30 MB dense 1351 and 1475. Bandwidth isn't the cause: with no limit, 30 MB dense still takes 1277. Past the light form's bound (`OPENING_MAX_BYTES`, 16 MB) the whole history is read: 100 MB dense 21 s, 300 MB ordinary 68 s (one sample each, a pool machine). Conversations on the owner's Mac that were worked in over more than a day are 36 MB at the median and 309 MB at p90. Every stage before the page works on the whole launch, while the page draws about ten rows.
- **Acceptance.** 3, 30 and 300 MB in one launch open within about 100 ms of each other, at or near the parent's target, over both routes, the first opening after a launch of the app included; the bytes that come down are bounded by a constant. Nothing lost or doubled where the first answer, the live events and X9's older pages meet, through a reconnect and an engine restart. What a reader of the launch folds from old events (open requests, tools and tasks at work, queued words, mode, model, usage, the plan) is there from the first answer, from an account the host keeps and never rebuilds by reading the launch at each opening.
- **Edges.** After G4's places (X9). Lands before G4's Find and ended conversations. **Contracts:** X4, X6, X9. **Required.**

### G12 · One proof of it all — direct

- **Purpose.** Find what falls between the parts.
- **Acceptance.** Parent-Level Acceptance as one repeatable journey on hosted machines: a Mac reading another Mac, and a Mac reading a Linux host, each over both routes, both kinds, with faults and old peers, twenty sessions on two machines, and the costs at rest beside today's. An agent's steps are witnessed on the route they really take, not from the app's. What it finds is mended.
- **Edges.** Blocked by G1 to G10 and G13. **Required.**

## Ordering

G2, G1's X8, G4 and G7 first: G2 because a wrong effect costs most, the others because they own what the rest consume. Then G3, G6, G8 and G9; then G5 and G10; then G12. Hosted Macs allow about three at a time, and RW9's last proof goes before all. G7 and sminos's half of G8 run on doperpowers' own gates and Linux, so they don't compete.

## Verification

This document gets one architectural review. G4 and G7 get specs of their own. Reviews of code: `high` for G1's X8, G2, G4, G6, G7, G8 and each part of G10 that adds a right or a command; `medium` for the rest. All on hosted machines with test profiles, no model call where a recorded engine will do. The owner's two Macs only after asking. Since 30 December, with hosted Macs queueing for hours: a scene of a feature that is green in the real app on the Linux pool lands; a hosted Mac is a condition only for what is the Mac's own (signing, launchd, install and removal, the menu bar, quit and launch, Gatekeeper, file watching). Before anything is installed, every e2e group runs once on Macs on the integrated master.

## Risks & Mitigations

- **More of a session shown than its reader may see.** X8 widens what crosses for terminal sessions. Its pull request is tested against every grade, against a session made private meanwhile, and against one engine id used by two sessions in turn.
- **A notice for everything.** Sessions that were silent begin to call. The local rules on quiet, doubling and focus apply unchanged, and the first snapshot after start stays quiet.
- **Costs at rest.** Summaries, coverage and receipts each add a little per session and machine. Each child states its bytes and wakes at rest; G12 adds them up.
- **Two repositories out of step.** Readers land before writers, and a capability says what is there. X11 is written for a peer that never learns it.

## Deferred / Out of Scope

- **Deferred:** moving a running session to another machine; an agent's own browser on Linux (its host can't check who is asking yet); following a file link to where the engine would (`files.follow`).
- **Out of scope:** new powers for terminal sessions; the hub keeping messages or text; a compute and cost page (MAWS #1293); mobile and web.

## Tracking Map

| Child | Grain | Base SHA | Artifact / PR | Status | Notes |
|---|---|---|---|---|---|
| G1 | direct | `1778c5c78b` | [X8 #1402](https://github.com/SSFSKIM/MAWS/pull/1402), #1422, #1428 | landed | X8 (`05234eb630`), its screens (`ac09e66332`), and what is of a dropped session by whose it was (`1487cc7789`). A request shows in 14 to 61 ms, a silent machine is named in 1.8 to 2 s. After this Mac slept, "since" can give the time it woke |
| G2 | direct | `1778c5c78b` | #1443 | landed | `5d14a04ad5`; [as built](2026-12-30-rw10-pressed-acts-report.md). Only a person's own message wakes a session elsewhere, one a person stopped only by Resume & send; everything else belongs to the launch it was pressed on. An answer takes one exchange instead of two (122 ms for 597). An older Mac still starts a stopped session on a plain Send, until it is updated |
| G3 | direct | `05234eb630` | #1412, #1427 | landed | The rows (`58ba0f99b4`): a session elsewhere shows on every list what a local one does, answered from the card. Once in a whole run a finished session read "Open, nothing running" for 150 s after its MAWS restarted; not seen in 14 plays since, and the scene now says which side was wrong |
| G4 | spec | `1778c5c78b` | [X9 #1416](https://github.com/SSFSKIM/MAWS/pull/1416), #1430 | landed | Places (`dff53cce8b`): a jump near the beginning of 30 MB in 0.14–0.16 s, 1.9–2.7 s before. Find past what is loaded and conversations that ended (`f8e873f192`): 0.6–0.8 s the first time in 30 MB, 4.1 s before |
| G5 | direct | `dff53cce8b` | #1421, #1429, doperpowers #1106 | landed | The listed sessions (`24dadee4f1`) and those that ended (`40458d4d5e`, sminos 1.164.0). Among 5,000 ended ones the first partial answer is there in 231 ms, all in about 1.9 s, then 0.36 s. Archived sessions stay out |
| G6 | direct | `05234eb630` | #1405, #1406, #1407, #1411, #1419 | landed | A paste too large is refused in words (`d437b19fa2`); first files go to the folder the chat started in (`896bf022b4`); X10, with results and saves of any size (`a317a173f1`); images and PDFs into a terminal session there (`6fecf0729b`). A job, a result or a picture is read from the conversation it came from, whatever its size (`bb2fe5ccc1`) |
| G7 | spec | `1778c5c78b` | #1423; doperpowers #1102, #1103, #1108 | landed | sminos (1.160.0, 1.161.0, 1.165.0) and MAWS (`da99581c2d`), proved between two hosts on Linux and on a hosted Mac. On the person's own machine `session.fates` doesn't ask whose session it is |
| G8 | direct | `5d14a04ad5` | #1459, #1466; doperpowers #1112 | landed | MAWS's half landed (`2ed45de152`): a halt, an idle retirement and an end with the machine wake on a plain Send; a stop by a person, and an end nobody can explain, ask for Resume & send. A press shows the words there in about 0.8 s on both routes. sminos's half is released with 1.166.3 |
| G9 | direct | `05234eb630` | [#1410](https://github.com/SSFSKIM/MAWS/pull/1410); doperpowers #1105 | landed | `537879748`, sminos 1.162.0. Files and pictures into a terminal session are G6's |
| G10 | decomposing | `5d14a04ad5` | [its own map](2026-12-30-rw10-g10-controls-design.md): #1446 to #1462, #1468 | landed | An app session on another machine takes what one here takes (`4064ba0c31`), but for the limits its table names. On the way: the handshake takes more than 64 capability names (#1464); `↑` of a member who doesn't own the machine is that chat's alone (#1450) |
| G11 | decomposing | `364b19ed48` | [its own map](2026-12-30-rw10-g11-machine-setup-design.md): #1465, #1469, #1484, #1490, #1495, #1497, #1499, #1500 | landed | Not a second Customize: what differs from this Mac, and one button that makes it the same and only adds. The comparison has landed (`55968ee6c3`), and so has the act itself with plugins and marketplaces (`1deee7280e`): one list, one touch, each thing looked at again right before it is changed. Connectors (`28fb7bd32d`), skills and instructions (`5eda8618a9`), Spaces and one chat's To-human (`a76940276d`), adding from everywhere a thing is met (`a67c5f5bec`) and settings (`910803d693`) followed. Only a Mac can show that what is replaced there lands in its Trash and that a long list reads well under Touch ID. The owner (30 December): MAWS may write skills, instruction files, rules, hooks and variables into Claude's folder on the person's own other machine, on a press |
| G12 | direct | `4064ba0c31` | #1477; mends #1470 to #1473, #1475, #1476 | landed | The day as one command, `pnpm e2e:rw-day`, on Linux, both routes, each of the eight checks with its runs in #1477. It found that a question of a chat not opened here could not be answered from Fleet, that a quick reply could go nowhere while a terminal caught up, and that Find took ten seconds over 32,768 short messages (now 2.7 to 4.2 s). Left for hosted Macs: native notifications, badges, wake counts, quit and launch; for two real machines: sleep and a mixed pair |
| G13 | direct | `05234eb630` | #1444 | landed | Newest work 136–146 ms after the press direct and 247–301 ms over the relay on hosted Macs, the same at 3, 30 and 300 MB (before: 73 s at 300 MB). Not met to the letter: the first opening after the app's launch through the relay, 412 ms against 340. Left: scrolling back page after page slows with what is loaded (70 ms a page, over a second after 550) |

## Outcomes & Retrospective

**What stands.** From one Mac a person sees which session on any machine needs them, answers it without opening it, finds what was said last week, opens and reads a conversation of any length at once, sends pictures and files, reads what a job printed, and starts, stops and wakes sessions elsewhere. An agent's message to another machine has a fate that is told. Where a terminal session or an older machine can't do a thing, the app says so and why.

**Parent-Level Acceptance, point by point** (January 2027):

| Point | Where it was played | Verdict |
|---|---|---|
| 1. What needs you | Each kind of request in unopened sessions of both kinds, answered here, there and on a third device (#1402, #1422, [the day](https://github.com/SSFSKIM/MAWS/pull/1477), [the busy machine](https://github.com/SSFSKIM/MAWS/pull/1524)); on hosted Macs too | Met. macOS's own notice for another machine's request rests on unit tests |
| 2. What a row says | Sidebar, Fleet, hover card, Recent (#1427, #1477, #1525) | Met |
| 3. Finding it again | Both kinds, ended ones among them, at the words, and taken up again there (#1429, #1430, #1525) | Met. Archived sessions stay out |
| 4. Long conversations | 3, 30 and 300 MB open in 0.14 s direct and 0.25 to 0.3 s over the relay at the median on hosted Macs (#1444) | Met but for the first opening after the app's launch over the relay, 0.41 s against 0.34. Scrolling back slows with what is loaded, from 70 ms a page to over a second after 550 |
| 5. Files, results, jobs | Any size, both kinds (#1406 to #1419); the end of a long output in one press (#1526) | Met. A background shell of a terminal session is ended at its terminal |
| 6. A press acts on what was shown | Launches ending before and after the press, opposite answers on two devices, a stale Stop (#1443, #1503) | Met. An older Mac still starts a stopped session on a plain Send |
| 7. An agent's message, a session's whole life | Two real sminos daemons and hosts (#1459, #1477, #1525) | Met |
| 8. Older versions | An older app, host and sminos on either side (#1477) | Met; the rest is refused with why |

**Costs at rest** are those of the day's quiet ten minutes on Linux: the app's processes 10% more CPU than before this child on the direct route and 3% on the relay, the same bytes. Wakes on a Mac weren't counted.

**Recomposition.** Lineage and the review across parts were done for the whole of RW10 to RW12 together ([ledger](../ledgers/2026-12-31-rw12-integration-review.md)): thirteen faults, all mended. Then two journeys no part was given were played on both routes ([#1525](https://github.com/SSFSKIM/MAWS/pull/1525), `scripts/rw-cuts.sh again` and `between`): last week's conversation taken up again, and an agent, a person and a restart on one session. With the busy machine they found what follows:

- On a Linux machine a terminal session's request reached nobody: Claude Code writes the start of its process there in another form, so every such session was taken for a dead one (#1525).
- An app session stopped by a person, or whose engine had ended in a crash or with its machine, was gone from the other Mac's lists after 5 s and couldn't be opened there; one slow to start again was refused with "no longer lets you open this session". Its membership now ends when MAWS says that the session is over, not when its process is gone (doperpowers #1131, #1527).
- A machine known to be silent lost its name for up to 8.5 s when the first request came from another one (#1524).
- A reply from Fleet stood at "Sending…" for good (#1525), "Send again" was offered where it could only fail, and an ended conversation didn't say how it goes on (#1526).

**What it taught.** The two gravest had passed every scene because the stand-ins were kinder than the world: a process record in the Mac's form on Linux, and a stop followed at once by the next step, inside the 5 s in which nothing had yet been cleared away. A stand-in has to be checked against the real program on each system, and a state has to be looked at after it has been left alone.

**Left, and known:** the limits named in each child's row; after a session moved to another machine, Send again goes to the old one; milliseconds between the last check and the removal of a worktree; the setup of another machine can lose a change that another program makes between the last look and the write; sminos before 1.166.10 drops stopped app sessions as before, and those already dropped come back when they are opened on their own machine.
