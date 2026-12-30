# What became of a message (RW10 G7, 2026-12-30)

> **Parent:** [Supervision, depth and peer work across machines](2026-12-30-rw10-supervision-depth-peers-design.md), child G7; it owns X11 and uses X5. The rulings behind it: [P5's message reach](../plans/2026-11-05-p5-o18-message-reach.md) (D1 to D6). Two repositories: sminos in doperpowers (`sminos/`), the app here.

## Purpose

An agent that writes to a session on another machine is told "recorded (on mini)". That is true of this machine's disk and of nothing else. Whether mini was on, whether it gave the message to the session, whether the session ever read it: nobody says, so the agent waits for an answer that can't come, or asks twice. The person reading along sees "Sent".

After this work an agent, and the person reading its conversation, can say of each message and each recipient how far it is known to have come. The agent is told at once only what is true at once. It can ask later. It is told unasked when the message turns out not to have arrived. And a receiving machine that is interrupted while it hands a message over leaves it in the conversation once.

## Progress

- [x] (2026-12-30) Approved baseline `2c3aa59b5f` by the coordinator, with three additions; architectural review folded.
- [x] (2026-12-30) sminos 1.160.0: once in the conversation (doperpowers #1102).
- [x] (2026-12-30) sminos 1.161.0: the fate is read, asked for and told, and the receiving machine reports (doperpowers #1103).
- [x] (2026-12-30) MAWS: the words and the parser, and the later steps on the sent message, here and from another machine.
- [x] (2026-12-30) Acceptance played between two hosts; reviews at `high`; Outcomes written.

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
| `kept` | written on the sender's machine; that it has left isn't confirmed | it stands in the machine's log |
| `left` | has left the sender's machine; nothing is known since | the hub's own statement of what it holds of this machine's covers it. What the machine handed to its endpoint proves nothing: the endpoint keeps it while the hub is away. The hub says it only as a project is opened, so a sender whose message is still `kept` after 20 s has its machine open the project again to hear it |
| `there` | on the recipient's machine and not handed over; that passes by itself | that machine says so |
| `held` | on its machine; waits for something that doesn't pass by itself | that machine says so |
| `undelivered` | known not to have arrived, and nothing will deliver it any more | the hub withheld it or refused it for its audience, or that machine gave it up or refused it |
| `handed` | given to the session's process, not yet seen in the conversation | the write to its inbox went through |
| `entered` | in the conversation | its row in the transcript, or the receipt's admission |
| `answered` | the recipient wrote to the sender after it had entered | a later message of it to the sender, by the recipient machine's clock |
| `unknown` | nothing proves any of these | that machine can't tell whether its hand-over was made; or what was known is past its keeping |

`kept < left < there, held < handed < entered < answered`, and `undelivered` ends it. A later step replaces an earlier one; `there` and `held` may alternate, and a message proven lost goes back from `handed` to `there` while it is owed again. The one other way back is a right that ended or a session that went: whatever was shown before, every surface then answers `kept` or `left`, the same for both, and none keeps the further step it had. `why` is a code. An unknown `why` is drawn as the plain step, an unknown `step` as `unknown`.

What makes each word safe to act on:

1. **`undelivered` is never said on absence alone.** A host asked about an id it has no record of may say `undelivered` only if the same durable write closes that id, so that a late first try with it is refused. A look that closes nothing answers `unknown`.
2. **Forgotten is not "never arrived".** Every keeper of fates can tell "older than what I keep" from "never seen", and answers `unknown` for the first. sminos keeps its evidence 14 days, as the arrival ledger does, at most 512 messages a session and project (about 60 KB); what the log itself holds stays.
3. **After `handed`.** If the process ends first, it is `undelivered` only once the conversation was read to its end, doesn't hold it, and no process has it. If it can't be read, `unknown`. For a person's send nothing tries again by itself. Agents' messages keep their own rule: what is *proven* lost is owed again, up to three copies, and only then given up.
4. **A code that speaks of the session goes only to who may view it.** `stopped`, `cwd`, `transcript`, `mode` and their like describe the recipient's session. The machine that holds the fact strips the code, not the app. By id only the sender, or the recipient's owner, may ask.
5. **After `undelivered`, "Send again" is a new id made by a press. After `unknown`** the person is told that it may have arrived before they send again.

### What the sender may be told

**[binding — the parent's X11, P5's D3]**

- A refusal by the recipient's machine because its session isn't the sender's to reach is never reported, and never noted as anything that could be.
- The report is written by the recipient's session *to* the sender's, through the same choice of audience as any message (`stream_for`). If that session could not write to the sender now, or the message had an audience and the report's would be wider, nothing is written. The endpoint judges it again when it signs. A report signed just before its session was closed can still reach the log, like anything that session said last; the next rule keeps the sender from being told of it.
- The sender's machine judges once more each time it answers or tells: could this session send to that one now, by the test a new message has to pass? Where another session continues the sender and hears the notice in its place, the question is asked for that one. If not, only what the sender's own side knows is said: `kept`, `left`, or the hub's refusal. A session the sender may not reach, one that closed to them afterwards and one that is gone then answer alike, and like one that never answered: `kept` or `left`, "nothing is known since".
- The hub's refusal stays what it is, `undelivered` with `not-reachable`, the same for a hidden and a missing session. So there are two answers, and the hub's acceptance decides between them: hidden, closed or missing when the hub judged the message is `not-reachable`; hidden, closed or gone after it had taken it is `left`. Within each the causes read alike.
- A report carries no code about the session. `held` goes bare. The reason is taken, at the moment it is told, from what the recipient's machine already publishes about the stopped session, and only where both sessions have the same owner. What `say` prints at once for a session known to be held follows the same rule, on this machine too. The codes a report does carry are about the message or the machine: `read-only`, `ended`, `lost`, `failed`.
- Where another session continues the recipient, each of the two speaks for itself: what one said is told only while the sender could write to that one, and is believed only from a machine that signs for that one.
- A machine that is silent is said to be silent. No answer names sleep, and none is inferred.

### How a fate travels

**[binding — the wire between machines]** One event in the log that holds the message, under the recipient session's own writer or its stream for the audience the two sessions share:

```json
{"kind": "fate", "session": "<the sender's session>",
 "of": [{"writer": "<the message's writer>", "seq": 12, "n": 0, "step": "entered", "why": "…", "at": "<ISO time>"}]}
```

- `n` is the recipient's place in the message's own `to`. The recipient is never named: an id inside `of` would be a reference that no reader's audience check sees.
- There is no `to`, so no version ever delivers it.
- A reader believes it only from the session at that place, or the one that continues it, and only when it is signed by a machine that the hub has taken a snapshot of that session from. The hub binds snapshots to a session's machine and doesn't bind a report, so another machine could else write one under the same session id.
- It is written for messages of sessions on another machine. Broadcasts, a person's words and a program's notices have none.

**What it costs the shared log.** A step is reported when it has stood: an arrival or an end after 5 s, with every arrival since beside it, so that a run of messages costs one event every five seconds; `there`, `held` and `handed` only after 30 s. A message that arrives normally costs one event of about 300 bytes, one that waits costs two or three, and no more than one of each step in a row. Nothing is written while the machine has no link to the hub: what changes meanwhile is told as its last state. At rest there are no wakes and no bytes.

**Weighed.** *The DX4 `delivery` that sminos already sends its endpoint* would need the hub to keep and forward outcomes, which the composite rules out, and a sender that is off would miss them. *A peer call when asked* costs the log nothing but answers only while both are up, which is the case that needs it least. *A mark on the next message back* ("I have seen up to 12") is free, but a session that never answers is the question. *Only failures* would leave "arrived" and "never got there" looking the same, which is the fault.

### Once in the conversation

**[binding]** The receiving machine writes, durably and before the write to the session, that it is about to hand this message over and where the conversation ended then. After an interruption it does not hand it over again until it knows:

- it finds it in the conversation: settled, `entered`;
- a later message arrived there, or no process or another one runs the session now: it is not on its way, so it goes now;
- the session is idle a quarter of an hour later, the conversation is read to its end, and the watching process has itself been awake that long: the same. An engine that stands still was seen to take a message up seven minutes late, so a minute's idleness proves nothing;
- otherwise it waits, nothing is reported of it, and what the same sender wrote later waits behind it. The window is the few milliseconds between the mark and the write, so the wait is rare.

Where it can't look (the owner turned the arrival check off, no daemon runs, an older copy of sminos on the machine picks the message up), the message is settled as uncertain and not sent anew by itself. The mark is therefore the one that older copies already obey (`pushed` with `sent?` in the delivery record). For a session run by MAWS the receipt is marked handed before the write; its own release and admission settle it as today, and one that is found nowhere under the same conditions as above is handed over again. A run of several messages, which only an operator's `send` makes, is marked at its first; an older copy would hand the rest over again.

A message given up on stays given up: a session that moves to another machine isn't owed it again, since its sender may have been told to send another. The same goes for what was still owed or unread when its session ended, if that session comes back; so the sender is told that sending it again reaches it then, and that nothing else will.

*Weighed:* asking the engine whether it has a message would need an answer the engine's inbox doesn't give. An id the engine drops doubles by doesn't exist.

### What the agent reads

**[binding wording, except where a review finds clearer]**

- At once, for a session on another machine: `planner: written here, on its way to mini; not known yet whether it arrives`. Once a call, after the recipients: ``note: `sminos fate atlas/51c2a9d0:12` says what became of it; you are told if mini says it did not arrive``. A session known to be held keeps today's sentence.
- Asked: `sminos fate <project>/<ref>` for one message (a ref can name one in each audience a sender writes under; all of the sender's that it names are given, each with its time and first words, and `--json` has the full position as `id`); `sminos fate` alone for this session's messages of the last day that are neither entered nor answered, and for those that did not arrive or are held as far back as they are kept, since a notice names only the first of several. It answers for the session it runs in alone. One line a recipient: what is known, since when, and, where there is one, what the agent can do next. For example: `planner on mini: left this machine 14:02; nothing is known since. Sent again it may arrive twice.` `--json` gives the fates as above.
- Unasked: one notice for each message that is known not to have arrived, or that is held though the sender wasn't told so when it was sent. It goes by the way of today's notice of the hub's refusal, which becomes one of these: to the sender's session while that is live, several in one frame, no answer wanted, waking no one. It waits for that session for the 14 days the evidence is kept; the text sminos writes at the session's next start says the same sooner, once: three lines at most, and `sminos fate` for the rest. Nothing is said not to have arrived while its machine will still try again. A crash at the moment of telling may repeat one notice; none is dropped for it. Arrivals, answers and passing waits are never told unasked.
- Within one machine `sent` stays; `sminos fate` answers for these too, from the evidence itself.

### In MAWS

**[binding]** "Sent" is never said for "written here", in the row, in the reply line and in what an earlier failure counts as mended by. A later message mends an earlier failure only if it is *known* to have reached the same session, by address and not by name.

The sender's machine keeps a small listing, `$SMINOS_HOME/fates/<session>.json`, published as `sminos/types/fates/`, rewritten whole by a rename: the newest 200 messages to other machines of the last 14 days. MAWS on that machine follows it and offers it as a read of a session with a "changed" beside it, behind a capability; a terminal session and an app session answer alike. Both are for the sending session's owner alone: someone who may only read that conversation may have no right to know that the recipient exists, let alone what it does. They see what the tool said at once, which stands in the conversation. The open conversation joins it to its rows by the message's ref, which the tool's own answer holds. Where the machine or the app there is older, the row shows what the tool said at once and no more.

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

Every landing is safe alone. Order: MAWS, which reads both sentences and the listing where there is one; sminos's hand-over; then sminos's readers and reports together, since an older sminos leaves the event unread and nothing else reads it.

## Acceptance & Verification

Two sminos homes that share a log as the hub shares it, then two real machines through a real hub and endpoint (a Mac and a Linux host), with engines that are recorded or stood in for. For a recipient that is at work, idle, stopped and woken, stopped and held, whose machine is away, on an older sminos, read-only, and that refuses the sender:

1. The sender's tool says at once only that it was written here. `sminos fate` then gives the step of the table, and moves with the evidence. The sender is off while the message arrives, and restarted: it learns it on return. One message to four recipients in four states gives four answers.
2. A message given up on, refused by a read-only machine, or whose session ended is told to its sender across a restart of either daemon at any point, once but for a crash while telling. To a sender stopped meanwhile and resumed three days later it is told at its start. Three of them come in one notice. An arrival comes in none.
3. The receiving daemon is killed before the mark, after it, after the write, after the note and after the settlement, for a terminal session and for one MAWS runs, working, idle, and idle by its record but minutes late to take the message up. Each time the conversation has the message once, and the fate ends as `entered`. An older copy that finds the mark hands nothing over again, and the sender reads that it isn't known, never that it arrived or didn't.
4. For a session the sender may not reach, one that was closed and one that is gone, each once before the hub judged the message and once after: within each of the two groups the answers of every surface (the tool, `sminos fate` with and without `--json`, the listing, MAWS) are the same text but for name, ref and time, and no notice comes for one that did not come for the others. The receiving machine writes no report for a session closed to the sender, a report already in the log is no longer told, and one written under the session's id by another machine is never believed.
5. Bytes and events: 100 messages that arrive make at most 100 reports and, in bursts, fewer; at rest nothing is written and nothing wakes.
6. MAWS, for a sender here and on another machine over both routes, terminal and app: the sent message and the reply line show the same steps as they change, survive a restart of the app, and show what the tool said where the other side is older. Pictures, light and dark.

Hermetic tests in `sminos/tests` and MAWS's unit and endpoint suites carry 1 to 5 and the table's every row; gates are doperpowers' `ci-gate` and MAWS's `static,unit` plus the e2e group that draws the row. One architectural review of this document; the branches at `high`.

## Out of scope

Waking or stopping a session from afar (G8), a person's Send (G2, with these words), reports for broadcasts, and any keeping of messages or outcomes at the hub. A channel's messages answer with what the sender's side and this machine's own evidence know; a report across machines in a channel's log waits until its roster rules are looked at, and goes to the residue.

## Outcomes & Retrospective

A sender now reads what is known of its message, from "written here" to "it wrote to you", and is told unasked when it did not arrive. A message whose hand-over was cut off is in the conversation once. Three pull requests: sminos 1.160.0 and 1.161.0, and MAWS's half (wire 3.125, rl2 1.34, `rl2.fates`).

**Played.** `pnpm e2e:rw-fate`: two hosts on one machine with a real hub, real endpoints and real sminos daemons, engines stood in for, on Linux and on a hosted Mac. Every step came as the table says, with the other machine away, the sender off, either endpoint restarted, five kills of the receiving daemon in the middle of a hand-over, read-only, and an older sminos at either end. Forty messages in a burst made six reports of 2.8 kB together; for 30 s at rest nothing was written. MAWS's rows and the reply line went through both routes and a restart of the app in `e2e/remote.spec.ts`.

**What the build changed in the design.**

- The hub says what it holds only as a project is opened, so a message stayed "written here" for good. The sender's machine now asks again while something is `kept`.
- A continuation speaks for itself, on both sides: what it says, and what it may be told.
- What is `undelivered` is said only once its delivery is settled; a first failed try is `there`.
- The notice waits 14 days for its session and not one.
- MAWS says `session.fatesChanged` once more as someone stops being an owner, so that what only an owner may know leaves their screen.

**Not played.** Two machines apart (the two hosts shared one). A recipient that a real MAWS host runs: its receipt was stood in for. A session closed to another person: the live hub had one member, so that is covered by the tests of both repositories alone.

**Left.** A report across machines in a channel's log. `sminos fate` for a session that went on under another id. A hold within one machine is told unasked only where an uplink runs. After a move, a message handed over before it stays "handed over" until it is read. On the person's own machine MAWS doesn't ask whose session it is before it shows a session's fates: its local door can't tell another member's session from one that sminos doesn't know.

**Learned.** The evidence was in the receiving machine's files from the start; most of the work was in who may be told, and that is what both reviews kept finding. The live run found the one fault that no test of two homes could: what the hub never says unasked.
