# Supervision, depth and peer work across machines (2026-12-30)

> **Parent:** [One workstation across machines](2026-12-20-remote-workstation-design.md), child RW10. Uses X1 to X7; owns X8 to X11 below.
> Children dispatch by grain. Their commit of this document goes into the Tracking Map (`Base SHA`) at dispatch, and their pull requests cite this path and their id. Work in sminos lands in doperpowers under the same ids.

## Purpose

RW4 to RW9 made one remote conversation and one remote folder feel local: opening, reading, sending, stopping, working on files. A day's work is more than that. A person with sessions on several machines has to know which of them needs them, find a conversation from last week, read a very long one, look at what a background job printed, paste a picture, and trust that an agent asked on another machine got the question. Today each of these works for some sessions and quietly doesn't for others, most often for those started in a terminal. This child brings them to the level of the local app, or has the app say why not in words that are true.

## What the owner decided

- **[binding — the parent's]** The parent's "Owner decisions", its scope (Mac first; mobile, web and Fleet Web out) and "No attempt to grant a terminal bridge powers it lacks".
- **[binding — ruled 26 to 30 December]** Nothing goes out by itself after more than 5 s away, and nothing outlives the app but what was queued by a press.
- **Open, asked of the owner:** whether another machine's Customize page (skills, plugins, connectors) and engine settings can be changed from this Mac (G9). Nothing else waits for it.

## Parent-Level Acceptance

On two machines, a Mac and a Linux host, over the direct route and the relay, with app and terminal sessions on both:

1. An agent on the other machine asks for permission, asks a question and shows a plan, in sessions nobody has opened here. Each is counted, named by its kind, and announced once by macOS as a local one is; it goes when it is answered anywhere. While a machine hasn't reported, nothing here says that nothing is needed.
2. The sidebar, Fleet and the hover card say of a remote session what they say of a local one: working, waiting, failed, finished and unread, when it last did something, and that agents or jobs still run in it.
3. A word said last week, in either kind of session on any machine that is up, is found and opened at that place. A machine that is slow or away doesn't hold back the others' results, and is named.
4. The longest conversations open, page, jump and search within the parent's targets, also far from their end.
5. A picture or a file reaches either kind of session. What a job or a tool printed can be read to its end, and a background job can be stopped where its machine can stop it.
6. A press acts on what was on the screen when it was pressed. An answer, a Stop or a dismissal for a process that has ended never starts or touches its successor.
7. An agent's message to a session on another machine has a known fate: waiting here, on that machine, in the conversation, answered, or refused with why. A stopped session is woken by its own owner on request. Spawning, asking and stopping don't wait behind each other.
8. Older hosts and older apps behave as they do today and say what is missing.

At Recomposition the coordinator draws at least two paths no child was given.

## Grounding Baseline

Four surveys of master `719452d339` and doperpowers `b92a1cd3e` on 30 December, by reading; nothing was run. Their tables: [the ledger](../ledgers/2026-12-30-rw10-surveys.md). Children treat a row as a lead to be reproduced by a test first, not as a fact. What carries the cut:

- **A terminal session's items are dropped on the host.** The endpoint places every record of the machine's index as an app session (`src/endpoint/targets.ts`, `recordedPlacement`), and the roster gives a terminal session no rank under that lane (`src/endpoint/rl10/members.ts`, `record`). So its requests aren't in the machine's attention feed, and conversation search leaves its text out without a word. The row still says "waiting", from the listing. RW8's proof saw that row, not the request.
- **"Nothing needs you" is said too early.** For the first 10 s after start, and for up to 60 s after a link was lost, a machine that hasn't reported counts as quiet (`src/renderer/src/sidebar/unreported.test.tsx`, `src/shared/machine/link-phase.ts`).
- **A row knows little.** It carries state, title, owners and project (`src/main/org/rows.ts`), so an unopened session that finished isn't unread, and Fleet says "No subagents" while agents run.
- **A hit has no place.** Search answers with a session and a snippet, on this Mac too; an old message is reached by reading everything between.
- **A press can outlive its process.** `maws.ask.answer` and `session.stopTask` are not in `LIVE_ONLY` (`src/main/lane-b/remote.ts`), so with the launch gone they may start one.
- **What a job printed isn't offered at all** (`fs.readSpill` has no endpoint row), and Retry is shown. A terminal session takes no picture here, though its host would (`sminos.media`).
- **A message to another machine's session is reported as "recorded"** the moment it is written here; nothing tells its sender what became of it.
- **Urgent peer calls queue behind a spawn**, for as long as the spawn takes (`src/endpoint/peer-relay.ts`).

## Design

**One cause, one repair.** Most gaps above come from four missing facts: which session an indexed record is, where in a conversation something is, how to name a large result, and what became of a message. Each is one contract with one owner here. A child that needs one consumes it and doesn't make its own.

**X8, which session a record is.** [binding — attention, search, summaries and drafts must agree on who may see a session] The host resolves an indexed record to the session that is really there: its kind, its holder, its launch, and the address the listing uses. A member's right is judged on that. Where it can't be told, the item is withheld and the coverage says so. A viewer who may only list a session learns nothing new. The answer names the session as the roster does, so one session is never two rows.

**X9, a place in a conversation.** [binding — a search hit, a jump, Find and a notification lead to the same place] A public id of a message with the context it belongs to, and a bounded window around it that continues in both directions without a gap or a double. A rewind, a clear or a new launch makes a place say that it is gone, never lead elsewhere. Both kinds of session answer it; the two may do so by different means. No index checkpoint leaves the host.

**X10, a result by reference.** [binding — large things must not need a wide path right] What a tool or a job produced, and what a person attaches, is named by its session and its row or its message, and read or sent in bounded parts under RW7's rules (X6). It is no path: a right to a session is no right to its disk.

**X11, a message's fate.** [binding — a sender that can't tell "never arrived" from "not answered yet" asks twice] For each recipient: kept here, on its machine, held or refused with why, handed to the session, in the conversation, answered. Each step is said on evidence, and missing evidence stays "not known". Nothing infers sleep from silence. It is a report about the message and gives nobody a view of the session. Agents' signed correspondence keeps its own rules of delivery: it isn't the person's queue, and its lifetime doesn't change here.

**A press belongs to what it was made on.** Every act on something with a life of its own (a request, a task, a turn, an ask) carries the launch it was shown under. The host refuses it when that launch is gone, before anything is started. Send alone may wake, and only a session at rest; one that a person stopped asks for Resume & send (the parent's "In a conversation").

**Coverage is a fact of its own.** A count is of the machines that have reported. Quiet for the reader and complete for the machine are two things: a short drop needs no banner, but no sentence may claim more than is known. "No question waits" is only said when every machine that counts has said so; else the line names who hasn't.

**Wake is the owner's act.** A terminal session is woken by the sminos on its own machine, an app session by its MAWS. The app asks for it and is told what happened. It never starts a second writer, and "stopped on X" with no way on ends as a state. An agent's `halt` stays what sminos documents, a pause that a message ends; a person's stop is not that, and isn't undone by a message.

**A limit is said once, truly.** A control that can't be there says which of these it is: the terminal's to do, not on this version, not your right, away. No Retry where a retry can't help. The four words come from one place (`src/shared/ipc/remote-unavailable.ts` today).

**What was weighed.** *One child per panel* was the first idea. It would build X8 three times and X10 four times. *Richer roster records* would give rows their facts without a new feed, but a roster is read by everyone in the project, and what a session is doing is not theirs. *A tab's full watch for every row* would do it with no host change, and costs a conversation's traffic for each. *Carrying terminal sessions' missing powers by taking them over into the app* breaks the owner's rule on ownership.

## Children

### G1 · Where you are needed — direct (MAWS)

- **Purpose.** Attention that is complete and honest for both kinds of session.
- **Acceptance.** Points 1 of the whole: permission, plan, question, dialog and an async ask, in an unopened terminal and app session; two at once in one session; answered here, at the machine and on another device; the badge, the jump key, macOS's notice as its local twin. A view-only and a list-only member see what they may and no more. A silent machine at start, a link lost, a feed that stalls alone. After wake, missing coverage is named within 2 s of the route's return; a new request shows within one round trip and 250 ms.
- **Delivers for the others.** X8 in the endpoint, landed first as its own pull request.
- **Edges.** Blocks G3, G5, G6. **Contracts:** owns X8; X3, X4. Closes MAWS #605. **Required.**

### G2 · A press acts on what was shown — direct (MAWS)

- **Purpose.** Close the ways in which a late or stale press reaches another process than the one it was made on.
- **Acceptance.** For each act on a session: the launch ends between drawing and pressing, and between pressing and arriving, on both kinds, with a handoff to a background host among them. No start, no effect on the successor, and words that say what happened. A session a person stopped asks for Resume & send, and a crash between the two is found again. Answering a request takes one exchange with the machine where it takes two today.
- **Edges.** Blocks nothing; first, since a wrong effect costs most. **Contracts:** X4, X5. Bears on MAWS #943, #706. **Required.**

### G3 · What a row knows — direct (MAWS)

- **Purpose.** Follow a remote session without opening it.
- **Acceptance.** Point 2, for an unopened session of either kind, in the sidebar, Fleet, the hover card and Recent: failed, finished and unread, last activity as distinct from last issue, agents and jobs at work, its last words where the reader may view it, and a reply from there. Sorting and filters use the same facts as for local ones. A finished turn is announced as a local one is. "Unknown" is drawn as unknown. Cost: bytes and wakes for 50 rows at rest and at work, measured and bounded; no engine kept alive for it.
- **Edges.** Blocked by G1's X8. **Contracts:** X6, X8. **Required.**

### G4 · Long conversations — spec (MAWS, sminos)

- **Purpose.** Reach any place in any conversation without reading what lies between.
- **Acceptance.** Point 4: open, page back, jump to a message, Find, and return to the present while it goes on writing; 30 MB of dense and of ordinary text; both kinds, both routes; a rewind, a clear and a restart in between. No row twice or missing. Opening a long one meets the parent's target or the report says what stands in the way and what it would take.
- **Delivers for the others.** X9 on the host and in the client.
- **Edges.** Blocks G5. **Contracts:** owns X9; X4, X6. **Required.** Grain `spec`: it changes how two producers answer for history.

### G5 · Find it — direct (MAWS)

- **Purpose.** Search across all machines as one.
- **Acceptance.** Point 3: titles and text, both kinds; a hit opens at its words, marked; results come as each machine answers and don't move the selection; a machine that is away, indexing, older or failed is named. A session the reader may only list gives no text away. A place that is gone says so.
- **Edges.** Blocked by G1's X8 and G4's X9. **Contracts:** X8, X9. **Required.**

### G6 · Results, pictures and files of any size — direct (MAWS, sminos where a part is missing)

- **Purpose.** Nothing is out of reach because it is large or because the session is a terminal's.
- **Acceptance.** Point 5: a job's output live and to its end, a cut-off tool result, an ended agent's long transcript, a picture over 4 MiB; pictures and PDFs into a terminal session, as many as it takes locally; a text file over 4 MiB saved, and a paste over 4 MiB into a terminal delivered or refused in words. Typing beside each stays within RW7's bound. A reference for one session reads nothing of another. A job's Stop where the machine offers it.
- **Edges.** After G1's X8. **Contracts:** owns X10; X5, X6, X7. **Required.**

### G7 · What became of a message — spec (sminos, MAWS)

- **Purpose.** An agent, and the person reading along, know whether a message to another machine's session arrived.
- **Acceptance.** Point 7's first half: a recipient that is at work, idle, stopped, asleep, offline, on an older version, and refusing; the sender offline and restarted; the same message to several. The sender can ask for the fate later, and is told without asking when a message it was told had left turns out not to have arrived. MAWS shows the same steps on the sent message and in the reply line, and never says "Sent" for "written here". Nothing is delivered twice, and no private roster is given away.
- **Edges.** Blocks G8's wake. **Contracts:** owns X11; X5. **Required.** Grain `spec`: two repositories and mixed versions for weeks.

### G8 · Wake, start and stop from afar — direct (sminos, MAWS)

- **Purpose.** Act on another machine's sessions with a recoverable answer.
- **Acceptance.** Point 7's second half: a stopped terminal session is woken from Peers and from its tab with the message that wakes it, by its own sminos, and what kept it from starting is said (folder gone, history gone, a mode that asks, a failed start). A stop or a query during a spawn answers within its own bound. After a lost answer the same operation is asked about, never made again. A spawned session's row is there, pending, from the answer on, and opens in MAWS when it is ready. Restart and update of either daemon in the middle; both upgrade directions. The old findings (doperpowers #801, #802) are measured again on today's build, on a Linux VM.
- **Edges.** Blocked by G7 for the message that wakes. **Contracts:** X4, X5, X11. Closes MAWS #1092. Uses the peer actors RW2 left (`test/support/rw/peer-*`). **Required.**

### G9 · The rest of the controls — direct (MAWS, sminos for two)

- **Purpose.** Every control of a local session is there for a remote one, or says truly why not.
- **Acceptance.** Each row of the survey "acting in a session" ends as *there*, with a test through the endpoint, or *a true limit*, with its words. Terminal sessions: `@` files and the branch in the composer, a draft that survives a restart and a second device, the chooser for a file outside the folder, Open a copy here, Review's last turn, Dismiss of an async question. App sessions: telling an agent directly, a side thread, a plan's other ways out, `!`, `#`, further folders, fast, reloading skills, sign-in to a server that was added later, summaries on folded rows, a picture in a question sheet, a file on a hosted task. Each new command has its own grade and step-up; approve never comes to mean manage. Customize and engine settings of another machine: as the owner answers.
- **Edges.** After G1 (drafts use X8) and G6 (files use X10). **Contracts:** X4, X5, X8, X10. Bears on MAWS #686, #709, #862, #903. **Required**, but for what the owner leaves out.

### G10 · One proof of it all — direct

- **Purpose.** Find what falls between the parts.
- **Acceptance.** Parent-Level Acceptance as one repeatable journey on hosted machines, both routes, both kinds, with faults and old peers, twenty sessions on two machines, and the costs at rest beside today's. What it finds is mended.
- **Edges.** Blocked by G1 to G9. **Required.**

## Ordering

G2, G1's X8, G4 and G7 first: G2 because a wrong effect costs most, the others because they own what the rest consume. Then G3, G6 and G8; then G5 and G9; then G10. Hosted Macs allow about three at a time, and RW9's last proof goes before all. G7 and most of G8 run on doperpowers' own gates and Linux, so they don't compete.

## Verification

This document gets one architectural review. G4 and G7 get specs of their own. Reviews of code: `high` for G1's X8, G2, G4, G7 and G8, `medium` for the rest. All on hosted machines with test profiles, no model call where a recorded engine will do. The owner's two Macs only after asking.

## Risks & Mitigations

- **More of a session shown than its reader may see.** X8 widens what crosses for terminal sessions. Its pull request is tested against every grade, against a session made private meanwhile, and against one engine id used by two sessions in turn.
- **A notice for everything.** Sessions that were silent begin to call. The local rules on quiet, doubling and focus apply unchanged, and the first snapshot after start stays quiet.
- **Costs at rest.** Summaries, coverage and receipts each add a little per session and machine. Each child states its bytes and wakes at rest; G10 adds them up.
- **Two repositories out of step.** Readers land before writers, and a capability says what is there. X11 is written for a peer that never learns it.

## Deferred / Out of Scope

- **Deferred:** moving a running session to another machine; an agent's own browser on Linux (its host can't check who is asking yet); following a file link to where the engine would (`files.follow`).
- **Out of scope:** new powers for terminal sessions; the hub keeping messages or text; a compute and cost page (MAWS #1293); mobile and web.

## Tracking Map

| Child | Grain | Base SHA | Artifact / PR | Status | Notes |
|---|---|---|---|---|---|
| G1 | direct | — | — | not-dispatched | |
| G2 | direct | — | — | not-dispatched | |
| G3 | direct | — | — | not-dispatched | G1's X8 |
| G4 | spec | — | — | not-dispatched | |
| G5 | direct | — | — | not-dispatched | G1's X8, G4 |
| G6 | direct | — | — | not-dispatched | G1's X8 |
| G7 | spec | — | — | not-dispatched | |
| G8 | direct | — | — | not-dispatched | G7 |
| G9 | direct | — | — | not-dispatched | G1's X8, G6; the owner on Customize |
| G10 | direct | — | — | not-dispatched | G1–G9 |

## Outcomes & Retrospective

Pending: written after Recomposition verifies Parent-Level Acceptance.
