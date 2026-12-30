# What became of a message (RW10 G7, 2026-12-30)

> **Parent:** [Supervision, depth and peer work across machines](2026-12-30-rw10-supervision-depth-peers-design.md), child G7; it owns X11 and uses X5. The rulings behind it: [P5's message reach](../plans/2026-11-05-p5-o18-message-reach.md) (D1 to D6). Two repositories: sminos in doperpowers (`sminos/`), the app here.

## Purpose

An agent that writes to a session on another machine is told "recorded (on mini)". That is true of this machine's disk and of nothing else. Whether mini was on, whether it gave the message to the session, whether the session ever read it: nobody says, so the agent waits for an answer that can't come, or asks twice. The person reading along sees "Sent".

After this work an agent, and the person reading its conversation, can say of each message and each recipient how far it is known to have come. The agent is told at once only what is true at once. It can ask later. It is told unasked when the message turns out not to have arrived. And a receiving machine that is interrupted while it hands a message over leaves it in the conversation once.

## Progress

- [ ] This document reviewed; findings folded.
- [ ] sminos: once in the conversation (its own pull request).
- [ ] sminos: the fate is read, asked for and told (readers).
- [ ] sminos: the receiving machine reports (writers).
- [ ] MAWS: the words and the parser; then the later steps on the sent message, here and from another machine.
- [ ] Acceptance played; review at `high`; Outcomes written.

## What is there today

Checked on doperpowers `b92a1cd3e` and MAWS `b7884c3a7a`. The survey's leads held, with these additions that shaped the design:

- **The receiving machine already knows nearly everything.** `sminos_arrival` watches the conversation and proves an arrival or a loss; the receipts of a session run by MAWS prove its admission to the model; `sminos_outcomes` writes what delivery made of every event from outside. The outcomes go up to the machine's own endpoint, which drops them. Nothing goes back to the sender.
- **The log is the only thing two machines share that are never up together.** A peer call needs both. A project's log is replicated by the hub in every order of being on and off.
- **`to` is an address for every version of sminos.** Whatever kind an event has, a machine delivers it to the sessions its `to` names. A report that used `to` would be pushed by an older sminos as an empty message.
- **An unknown kind is harmless.** Older sminos, the endpoint and the hub store and pass it. The hub and the endpoint judge its audience from its `session` field, as they do for any event that names another session.
- **A crash between the write to a session's inbox and the note of it writes the message again**, also for a session run by MAWS whose receipt was still `prepared`. For subagents there is a mark written before the hand-over, and what follows an interruption is `uncertain`.

## Design

### The words (X11)

**[binding — one vocabulary; G2 and G8 answer with it]** A fate is `{id, to, step, why?, at?}`, one for each recipient. `id` is an opaque string made by whoever records the message, before anything has an effect: a person's send, its operation's id; an agent's message, its place in the log. `to` names the recipient.

| `step` | It means | The evidence |
|---|---|---|
| `kept` | written on the sender's machine, hasn't left it | the machine's own upload mark is short of it |
| `left` | has left the sender's machine; nothing is known since | the upload mark has passed it |
| `there` | on the recipient's machine and not handed over; that passes by itself | that machine says so |
| `held` | on its machine; waits for something that doesn't pass by itself | that machine says so |
| `undelivered` | known not to have arrived, and nothing will deliver it any more | the hub withheld it, or that machine gave it up or refused it |
| `handed` | given to the session's process, not yet seen in the conversation | the write to its inbox went through |
| `entered` | in the conversation | its row in the transcript, or the receipt's admission |
| `answered` | the recipient wrote to the sender after it had entered | a later message of it to the sender, by the recipient machine's clock |
| `unknown` | nothing proves any of these | |

`kept < left < there, held < handed < entered < answered`, and `undelivered` ends it. A later step replaces an earlier one; `there` and `held` may alternate, and a message proven lost goes back from `handed` to `there` while it is owed again. `why` is a code. An unknown `why` is drawn as the plain step, an unknown `step` as `unknown`.

What makes each word safe to act on:

1. **`undelivered` is never said on absence alone.** A host asked about an id it has no record of may say `undelivered` only if the same durable write closes that id, so that a late first try with it is refused. A look that closes nothing answers `unknown`.
2. **Forgotten is not "never arrived".** Every keeper of fates can tell "older than what I keep" from "never seen", and answers `unknown` for the first. sminos keeps its evidence 14 days, as the arrival ledger does, at most 512 messages a session and project (about 60 KB); what the log itself holds stays.
3. **After `handed`.** If the process ends first, it is `undelivered` only once the conversation was read to its end, doesn't hold it, and no process has it. If it can't be read, `unknown`. For a person's send nothing tries again by itself. Agents' messages keep their own rule: what is *proven* lost is owed again, up to three copies, and only then given up.
4. **A code that speaks of the session goes only to who may view it.** `stopped`, `cwd`, `transcript`, `mode` and their like describe the recipient's session. The machine that holds the fact strips the code, not the app. By id only the sender, or the recipient's owner, may ask.
5. **After `undelivered`, "Send again" is a new id made by a press. After `unknown`** the person is told that it may have arrived before they send again.

### What the sender may be told

**[binding — the parent's X11, P5's D3]**

- A refusal by the recipient's machine because its session isn't the sender's to reach is never reported, and never noted as anything that could be.
- The report is written by the recipient's session *to* the sender's, through the same choice of audience as any message (`stream_for`). If that session could not write to the sender now, nothing is written. The endpoint judges it again when it signs, the hub when it takes it. So a report can't outrun a share that ended.
- The sender's machine judges once more each time it answers or tells: could this session send to that one now, by the test a new message has to pass? If not, only what the sender's own side knows is said: `kept`, `left`, or the hub's refusal. A session the sender may not reach, one that closed to them afterwards and one that is gone then answer alike, and like one that never answered: `left`, "nothing is known since".
- The hub's refusal stays what it is, `undelivered` with `not-reachable`, the same for a hidden and a missing session. Whether a closing falls before or after the hub's acceptance decides which of the two answers comes; each of them is given for all three causes.
- A report carries no code about the session. `held` goes bare. The reason is taken, at the moment it is told, from what the recipient's machine already publishes about the stopped session, and only where both sessions have the same owner. What `say` prints at once for a session known to be held follows the same rule. The codes a report does carry are about the message or the machine: `read-only`, `ended`, `lost`, `failed`.
- A machine that is silent is said to be silent. No answer names sleep, and none is inferred.

### How a fate travels

**[binding — the wire between machines]** One event in the log that holds the message, under the recipient session's own writer or its stream for the audience the two sessions share:

```json
{"kind": "fate", "session": "<the sender's session>",
 "of": [{"writer": "<the message's writer>", "seq": 12, "n": 0, "step": "entered", "why": "…", "at": "<ISO time>"}]}
```

- `n` is the recipient's place in the message's own `to`. The recipient is never named: an id inside `of` would be a reference that no reader's audience check sees.
- There is no `to`, so no version ever delivers it.
- A reader believes it only from the session at that place, or from the one that continues it.
- It is written for messages of sessions on another machine. Broadcasts, a person's words and a program's notices have none.

**What it costs the shared log.** A step is reported when it has stood: an arrival or an end after 5 s, so that several go in one event; `there`, `held` and `handed` only after 30 s. A message that arrives normally costs one event of about 300 bytes, one that waits costs two or three, and no more than one of each step in a row. Nothing is written while the machine has no link to the hub: what changes meanwhile is told as its last state. At rest there are no wakes and no bytes.

**Weighed.** *The DX4 `delivery` that sminos already sends its endpoint* would need the hub to keep and forward outcomes, which the composite rules out, and a sender that is off would miss them. *A peer call when asked* costs the log nothing but answers only while both are up, which is the case that needs it least. *A mark on the next message back* ("I have seen up to 12") is free, but a session that never answers is the question. *Only failures* would leave "arrived" and "never got there" looking the same, which is the fault.

### Once in the conversation

**[binding]** The receiving machine writes, durably and before the write to the session, that it is about to hand this message over and where the conversation ended then. After an interruption it does not hand it over again until it knows:

- it finds it in the conversation: settled, `entered`;
- a later message arrived there, another process runs the session, or the session has sat idle for a minute, watched for at least half a minute since the restart, with the conversation read to its end: it was never handed over, so it goes now;
- otherwise it waits, `there`, and what the same sender wrote later waits behind it.

Where it can't look (the owner turned the arrival check off, no daemon runs, an older copy of sminos on the machine picks the message up), the message is settled as uncertain and not sent anew by itself. The mark is therefore the one that older copies already obey (`pushed` with `sent?` in the delivery record). For a session run by MAWS the receipt is marked handed before the write; its own release and admission settle it as today, and one that is found nowhere under the same conditions as above is handed over again.

*Weighed:* asking the engine whether it has a message would need an answer the engine's inbox doesn't give. An id the engine drops doubles by doesn't exist.

### What the agent reads

**[binding wording, except where a review finds clearer]**

- At once, for a session on another machine: `planner: written here, on its way to mini; not known yet whether it arrives`. Once a call, after the recipients: ``note: `sminos fate 51c2a9d0:12` says what became of it; you are told if mini says it did not arrive``. A session known to be held keeps today's sentence.
- Asked: `sminos fate <ref>` for one message; `sminos fate` alone for this session's messages of the last day that are neither entered nor answered. One line a recipient: what is known, since when, and, where there is one, what the agent can do next. For example: `planner on mini: left this machine 14:02; nothing is known since. mini may be off, or run a sminos that doesn't say. Sent again it may arrive twice.` `--json` gives the fates as above.
- Unasked: one notice for each message that is known not to have arrived, or that is held though the sender wasn't told so when it was sent. It goes by the way of today's notice of the hub's refusal, which becomes one of these: to the sender's session while that is live, within a day, several in one frame, no answer wanted, waking no one. Arrivals, answers and passing waits are never told unasked.
- Within one machine `sent` stays; `sminos fate` answers for these too, from the evidence itself.

### In MAWS

**[binding]** "Sent" is never said for "written here", in the row, in the reply line and in what an earlier failure counts as mended by. A later message mends an earlier failure only if it is *known* to have reached the same session, by address and not by name.

The sender's machine keeps a small listing, `$SMINOS_HOME/fates/<session>.json`, published as `sminos/types/fates/`, rewritten whole by a rename: the newest 200 messages to other machines of the last 14 days. MAWS on that machine follows it and offers it as a read of a session with a "changed" beside it, both at `view`, behind a capability; a terminal session and an app session answer alike. A reader who isn't the session's owner gets it without the codes. The open conversation joins it to its rows by the message's ref, which the tool's own answer holds. Where the machine or the app there is older, the row shows what the tool said at once and no more.

A row says one thing for a message, the least far of its recipients, and lists each when opened: written here, on its way · not known · waiting on mini · held on mini · handed over · in its conversation · answered · not delivered. Arrival is quiet: the row of a message that is in the conversation looks as a sent message does today.

The words for a person, for every step and code, are one table in `src/shared`, which G2's `session.send.waking` and G8 use too.

### Older versions

| | What happens |
|---|---|
| Older sminos at the recipient | It reports nothing: `left`, "nothing is known since". It hands over as before, doubles after a crash included |
| Older sminos at the sender | The report lies in the log unread. The agent is told "recorded", as today |
| Older sminos beside the new one on one machine | It obeys the mark before the hand-over; it settles as uncertain what the new one would have looked up |
| Older MAWS, newer sminos | The new sentence is one it doesn't know: it shows "not confirmed" with the words |
| Newer MAWS, older sminos | "recorded (on mini)" is shown as written here, on its way |

Every landing is safe alone. Order: MAWS's reading of today's words, and the hand-over; then sminos's readers; then the reports; then MAWS's later steps.

## Acceptance & Verification

Two sminos homes that share a log as the hub shares it, then two real machines through a real hub and endpoint (a Mac and a Linux host), with engines that are recorded or stood in for. For a recipient that is at work, idle, stopped and woken, stopped and held, whose machine is away, on an older sminos, read-only, and that refuses the sender:

1. The sender's tool says at once only that it was written here. `sminos fate` then gives the step of the table, and moves with the evidence. The sender is off while the message arrives, and restarted: it learns it on return. One message to four recipients in four states gives four answers.
2. A message given up on, refused by a read-only machine, or whose session ended is told to its sender once, across a restart of either daemon at any point. Three of them come in one notice. An arrival comes in none.
3. The receiving daemon is killed before the mark, after it, after the write, after the note and after the settlement, for a terminal session and for one MAWS runs, working and idle. Each time the conversation has the message once, and the fate ends as `entered`.
4. For a session the sender may not reach, one closed after the message was accepted, and one that is gone: the answers of every surface (the tool, `sminos fate` with and without `--json`, the listing, MAWS) are the same text but for name, ref and time, and no notice comes for one that did not come for the others. The receiving machine's log holds no report for the first two.
5. Bytes and events: 100 messages that arrive make at most 100 reports and, in bursts, fewer; at rest nothing is written and nothing wakes.
6. MAWS, for a sender here and on another machine over both routes, terminal and app: the sent message and the reply line show the same steps as they change, survive a restart of the app, and show what the tool said where the other side is older. Pictures, light and dark.

Hermetic tests in `sminos/tests` and MAWS's unit and endpoint suites carry 1 to 5 and the table's every row; gates are doperpowers' `ci-gate` and MAWS's `static,unit` plus the e2e group that draws the row. One architectural review of this document; the branches at `high`.

## Out of scope

Waking or stopping a session from afar (G8), a person's Send (G2, with these words), reports for broadcasts, and any keeping of messages or outcomes at the hub. A channel's messages answer with what the sender's side and this machine's own evidence know; a report across machines in a channel's log waits until its roster rules are looked at, and goes to the residue.

## Outcomes & Retrospective

Pending.
