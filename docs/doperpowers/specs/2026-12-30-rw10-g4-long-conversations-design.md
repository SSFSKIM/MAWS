# Long conversations: a place, and the window around it

> **Parent:** [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), child G4, owner of contract X9; it uses X4, X6 and X8. Work in sminos lands in doperpowers under the same id. G5 (search across machines) builds on the place this document defines.

## Purpose

A person can go to any message of any conversation they may read, however long it is and wherever it runs, and see it within about the time an ordinary opening takes. They read on from there in both directions, find a word said near the beginning, and return to the present, while the session goes on writing. A conversation whose session ended last week and is in no list opens the same way, for reading.

Today this costs everything that lies between. A jump or Find loads each page from the end back to the message. For a terminal session a jump gives up after 2 s and says the message is missing, though it is only older than what is loaded. A conversation that left the lists cannot be opened at all.

To see it: open a 30 MB conversation on another machine, press a search hit from its first hour, read on towards today until the live conversation takes over under your eyes, and press "Back to now" from anywhere on the way.

## Progress

- [x] Baseline measured (2026-12-30, hosted Macs): the opening, a far jump, Find near the beginning, paging back.
- [x] Architectural review folded (2026-12-30): rights to ended conversations, the window's list, the join and Find's text were tightened, and P8 became conditional.
- [x] Read and approved by RW10's coordinator (2026-12-30, at `d9c6bfd5f1`).
- [x] sminos: what it can prove of a session that ended (doperpowers PR 1101, sminos 1.159.0, 2026-12-30).
- [x] MAWS, the host's half and the client's one way to a place (PR 1416, 2026-12-30). At 30 MB a jump takes 137 to 156 ms, where it took 1.9 to 2.7 s.
- [x] MAWS, Find past what is loaded, and ended conversations (2026-12-30). A word near the beginning of 30 MB is found in 0.6 to 0.8 s, then in 0.3 to 0.4 s; it took 4.1 s.
- [x] The opening of the very long, as the baseline decides: it asks for it, and has become G13, with [a design of its own](2026-12-30-rw10-g13-first-answer-design.md). It lands after Find and ended conversations, on the coordinator's word.
- [x] After-figures, reviews, pull requests (1416, 1430, and G13's).

## Terms

- **Transcript:** the engine's `.jsonl` file of one conversation, named by the engine's session id. Both kinds of session have one.
- **App session, terminal session:** one MAWS runs, one started in a terminal and seen through sminos.
- **Present:** the live conversation as its tab holds it today, with its newest work.
- **Far window:** the part of a conversation around a place, drawn apart from the present.
- **Current branch:** the messages the conversation consists of now. A rewind takes messages off it; they stay in the file.

## Design

### P1. A place names its conversation, not its session

**[binding — X9; stored and sent by search, notifications, jumps and Find alike]** A place is

```ts
{ conversation: SessionId; message: MessageUuid; block?: number; words?: string }
```

on a machine that the caller names beside it. `conversation` is the engine's id of the transcript. An app session id is not enough: after a `/clear` it points to another transcript. Nor is the message's id: a fork copies the messages of its original under the same ids. `block` and `words` only say where in the message to land and what to mark; what they name may be missing without the place being gone. No file path, offset, cursor or index checkpoint is part of a place, and none leaves the host as one.

Whatever makes a place from now on (a notification, a scheduled row, a request card, a search hit) writes the conversation down when it is made. An input from before that holds only an app session and a message. The host then looks in the conversation that session is in now and nowhere else; where the message isn't there, the answer is `gone: not-here`, which doesn't claim that the message is lost.

### P2. What a place comes to

**[binding — "somewhere else, silently" is never an answer]** The host judges the place against the current branch at the time of the ask.

| What happened | Answer | What the person sees |
|---|---|---|
| It is there | `window` | The message, marked, in the far window or in the present |
| A rewind took it off the branch | `gone: rewound` | "This message was taken back. It isn't in this conversation any more." |
| The session was cleared, or a new launch began another conversation | `gone: moved-on` for the session's tab; the place still names the earlier conversation | "This session has started over since. The message is in its earlier conversation", with Open where P6 lets the reader have it |
| The session was resumed and the message is still on the branch | `window` | As if nothing had happened |
| The session went on under another id (sent to the background) | Where MAWS has confirmed that the new conversation repeats the old one, `window` in the new one, and the answer names it. Until then, or where it doesn't repeat it, the conversation the place names, as for a cleared one | The message |
| The conversation was forked | The place stays in the conversation it names | The original. The fork has places of its own, also where it copied the message |
| Compaction | `window` | The message, and the compaction's line where it stands. Compaction removes nothing from the transcript |
| The session moved to another machine | `gone: elsewhere`, naming the machine only to a reader who sees the session listed there | The app asks that machine once, for the same conversation and message, and says which machine answered. Otherwise "This conversation has moved" |
| The id is in no message of that conversation | `gone: absent` | "This message isn't in this conversation any more." |
| The place names only an app session, and the message isn't in the conversation it is in now | `gone: not-here` | "This message isn't in this session's present conversation." |
| The engine replaced the message (a reply taken back and written again) | `gone: replaced` | "This message was replaced by a later one." |
| The transcript was cleaned up | `gone: cleaned` | "This conversation's history is no longer kept on ‹machine›." |
| The host has no reading of that transcript (it lies in another Claude configuration folder than the one MAWS reads there) | `unread`, only to a reader who may read it | For a session that is there, the app reads back to the message in the present, with progress and Cancel. For an ended one, `unavailable` |
| The host is still reading the transcript for the first time | `reading`, with the share read | Progress, and Cancel |
| The reader may not read it, or there is none | `unavailable`, one answer for both | "This conversation can't be opened." |

The parent says that a new launch makes a place say it is gone. This is read as a launch that begins another conversation. One that continues the same transcript leaves the message where it was, and calling it gone would be untrue.

Two of these are said by the window and not by the host, which can't tell them: `moved-on`, when the tab the ask came from is in another conversation now, and `elsewhere`, when the lists show that conversation's session on another machine.

`gone` is said where the person is; nothing opens and nothing scrolls. A notification opens its session as it always did, since that is what it is about; only the message in it isn't gone to. A place needs no ask only where the present is known to be that same conversation and draws the message as part of it; the present can also be showing turns that were taken back, and those don't count.

### P3. The far window

**[binding — the parent's "a bounded window that continues in both directions without a gap or a double"]** A place that is not loaded opens as a window of its own over the transcript. It is never spliced into the present. The present stays attached underneath and goes on hearing the session.

*Why not one list with a hole in it:* the present's state answers what runs, what waits and which agents live. An old stretch put before it would bring in tasks that began there and ended inside the hole, and those would read as running. A hole also has to be closed from both sides while both are being written.

**The host's answer.** `history.window` takes the conversation and either a place (`around`), or an edge of an earlier answer (`before` or `after`), with a byte bound. It answers whole turns, the edges for the next ask or null where the conversation begins or ends, and a `branch` mark. The rules:

- Every answer is cut from one ordered list: **the messages on the current branch, each once, as a fresh reading of the file would give them.** This is not the index's list of deliveries. That one repeats a message each time the branch flips back to it, keeps the first and the last of them for different questions, and can lose one that was rewritten under its own id while the file was replaced. An edge names one message and one block of that list, and the next answer begins right beside it. So two answers never overlap and never leave anything out, whatever is appended meanwhile.
- Where the host finds that its reading no longer gives that list (a message lost, a file replaced), it reads the file anew before it answers, and `branch` changes. An answer cut from a reading that has since been replaced is not sent.
- A turn is cut only where it alone is past the bound. **A message is never left out for its length.** One that is past the bound comes as the stretch around the place, or its beginning, and the rest is asked for within the message, both ways. Only a result, a picture or a file is left out and named, as history answers do today.
- `branch` names the host's reading of the file and the branch as that reading has it. It changes when a rewind or a retraction changes what an earlier answer held, and when the host has read the file anew (after a restart), since the order of a new reading may differ. A client that receives another one than it holds discards the window's pages and asks `around` the message the reader is looking at. If that message is gone, what is drawn stays, under the words of P2, with Back to now.
- An edge the host no longer knows is answered so, and the client does the same.

**One reader for both kinds.** MAWS's own host answers, by its index of the transcript. It already draws a terminal session that way on the session's own machine, and its index covers every transcript of the configuration folder it reads, whoever started the session. sminos's plane keeps serving the present of a remote terminal session unchanged. A second reader in sminos would mean two rules for what is on the branch and where a turn ends, and Find, jump and search would then differ by kind.

### P4. Where the far window meets the present

**[binding — the person asked to read on, not to change views]**

Rows are named alike in both forms: a prompt, a reply, a thought, a call and a turn's line carry the engine's own ids whether they were read from the transcript or heard live (`src/renderer/src/transcript/model/keys.ts`). Rows without one (some boundaries, errors) are never used to join.

- As the reader moves towards the present, the window's pages come to hold rows the present holds too. Both lists have those rows, but only one list is on screen, so nothing is drawn twice.
- Rows with the same name are not yet the same conversation: one side can hold a call between two rows that the other took back, and a group is named by its first call alone. **So the two are joined on their messages.** From the joining message to a last one that both have, both sides must list the same messages with the same blocks in the same order, each finished. Then the present takes the window's place on screen: at that row, the same distance into it. The person sees the scroll go on. The far window is then let go.
- If the present holds that stretch only in its light form, the content is read first and the handover waits for it.
- **Where that can't be shown** (the present was rewound past it, the two sides differ, or the present shows something the transcript doesn't have yet), the window reads to the last thing written. Under its last row stands "The conversation goes on now", which is Back to now. It is never joined by guess.
- **The two can disagree,** for a moment or for good. MAWS's index takes a rewind from its marker, sminos's plane from the next message written, and the plane keeps a reply's sibling that MAWS takes back. The rule above then finds no join, and the line under the last row is what the person gets.
- Handover happens only while the reader moves towards the present, never under someone who is reading or selecting.

### P5. Nothing in the far window acts

**[binding — an old question pressed as if it were new reaches a process it was not meant for]**

- Questions, permissions, plans, dialogs, queued messages, Stop, Undo, Edit and Rewind are drawn as history, without their controls. A call without a result reads as not finished then, never as running. The window's key is no session's key, so no row in it can look up what waits now.
- What reads stays: copying, opening a link, a file or a result, an agent's past transcript. **What is opened from the window is as much history as the window.** It carries the window's conversation and machine, is judged by its own right to be read, and has no Stop, no request, no composer and no "tell". It never falls back on the session or the folder shown in the tab: a file is opened from the folder the conversation says, or not at all. Today's openers go to the live panel, so they are not used here.
- The composer, the approvals, the panels and the session's state belong to the present throughout. Sending returns to the present, where the sent message appears.
- "Back to now" stands on the window at all times, for a live session. It says **New messages** once something was added since the person left, and **Waiting for you** when the session asks something; the second outranks the first. One press returns to where the present was, or to its end if the person was following it.
- An ended conversation in a tab of its own has no Back to now and no composer. Over a session's tab, where a place in its earlier conversation opens, the way back to the session stays. The heading says that it ended, when, and on which machine.

### P6. Who may read

**[binding — X8: judged for what is sent; a wider reader must not widen a right]** MAWS's index knows every transcript in its folder, other members' among them. That is not a right to any of them.

**A conversation whose session is there.** The host finds which session holds the conversation now, by its engine id. For a terminal session the right is judged on that session's own sminos record, by the way that already serves a terminal session's files (`TERMINAL_ROWS`, `src/endpoint/offers.ts`). For an app session it is judged as `session.events` is. Reading needs `view`. While a session moves between holders and the host cannot say whose the text is, it is withheld.

**Judged before anything is read, and again when it leaves.** The first judgement comes before the index is asked, before progress is told and before a wait of a kind that tells one refusal from another. The second comes after all reading and packing, at the moment of sending, for every answer: a page, progress, a match, an agent's transcript. It asks everything anew: the member and device, the holder, the conversation, the policy, and for an ended conversation sminos's statement and the machine's owner. If any of it changed or can't be told, the answer is `unavailable` and carries nothing. It never goes on under another right that would also have done: a session that came back between the two is refused once, and the next ask is judged as a session that is there.

**A conversation whose session has ended.** All of these hold, or the answer is `unavailable`:

1. sminos states that the session `ended`, by one of `ended`, `retire`, `continued` or `replaced`; or that it was `never` a member there. Every other standing (running, a member at rest, living elsewhere, a move of projects that was cut short, not known) is a no. The endpoint's own `gone` is no proof; it is also sent for a policy that could not be read and for a change of kind.
2. No process of MAWS's engine host runs or resumes it. MAWS's own list of sessions is no claim: it keeps a row for every transcript it ever found, a terminal's too, and keeps it after removal. A session MAWS put to rest to save memory is still a member for sminos, so the first rule covers it.
3. Whose it was, by sminos's record read strictly:
   - **final, and names the reader** as an owner by their own member id; or
   - **final, names no member at all,** and the machine is the reader's alone (below); or
   - **no record,** with nothing else known of whose it was, and the machine is the reader's alone.

The last two also need that **nothing sminos holds points to someone else**: no member named by an earlier membership or as the one who asked for it, no launch made for a member whose evidence never arrived, and no other machine's session that asked for it, unless that machine too is the reader's alone. `@machine` in a record is never resolved to today's owners here: that is how a listing reads it, and on a machine that changed hands or belongs to an org it would hand every ordinary session to whoever owns it now. **A provisional record is a no, whatever it names:** sminos writes one when the evidence of a launch for someone else could not be read.

**"Theirs alone" is one test, `theirsAlone`,** in `src/endpoint/whose-session.ts` with its rule in `docs/protocol/whose-session.md`. This child writes it; X8 (G1) then uses it for what hangs on an app session's earlier engine session after a `/clear`. It takes the member and the machine, is prepared once with the ranks, and is judged from what the machine holds at the moment of reading. The machine has one owner by name, the reader, by its enrollment and by every certificate that speaks for it. No org state the machine still keeps (the last 30 days) shows another. The note below shows none either. An org's machine is nobody's alone, also with one administrator. What can't be told is no. It is no right of its own: only a record that names nobody asks for it, and a session's absence from the endpoint's list is not such a record.

**The note, one lasting fact on the endpoint's own disk.** The first time this version runs, it writes down the org and the one owner it sees. From then on, another owner, several, or another org makes the note say `shared`, for good. A note that only recorded "I saw two" would miss the machine that was A's, was taken out, and came back as B's. So:

- It is compared with every state the endpoint verifies, in the step that adopts it and before older ones are pruned or replaced: each state of a catch-up and not only the last, a branch given up in a recovery, and a certificate that brings a machine in or changes what holds for it without a new state.
- It is written before anything is answered on that state. It outlives taking the machine out of the org.
- A note that can't be read counts as `shared`. No note means that this version runs for the first time.

*The limit, ruled as acceptable:* a member who left before the kept states began, and before this version ran, and whose ended session names nobody, is not detected. The history could be read back from the hub, but it buys too little. Where sminos knows of someone else, that always wins.

**Not covered.** Where the record names nobody and the machine is not the reader's alone, the conversation is `unavailable` and the machine's older conversations are `not covered`. A record that names someone else and not the reader always wins, over the machine's owner too. Shares and visibility are not looked at: a share ended with its session. Being the machine's administrator is not owning it.

**sminos's half is a read of what it has already recorded** (`ownership?`, sminos 1.159.0). Asked for one conversation by its id, it states whether and how the session ended, what kind of record it holds, whom the record and the session's memberships name, and which machine or launch it was started for. It judges nothing, and makes, renews and repairs no record. It answers MAWS's endpoint on the same machine alone, as things are at that moment, so asking again when the answer leaves is what keeps it fresh. The endpoint passes on nothing of the statement.

**Reading wakes nothing and lists nothing.** No engine of the session starts, no session is resumed, no member or listing is made, and nothing is written to the session's records. MAWS's own reading process may be started for it, as for any read today. There is no command that lists ended conversations; one is reached by a place.

**What the search is told.** The host can say of its older conversations `covered` or `not covered`, for G5 to show; a machine where sminos knows of further configuration folders is `not covered`. It says it for the machine, never for a conversation, and it gives no count: a member who may not read one is not told that it exists.

**What is no secret stays so.** `unavailable` is one answer, in the same shape, for a conversation that does not exist, one that is not the reader's, and one the host is not sure of.

### P7. Find past what is loaded

**[binding on its bounds; the parent's X6]** Find counts and marks what is loaded, as today. Past that, "Search earlier messages" asks the host for the next match and goes to its place, instead of loading what lies between. Reaching the last match of a far window asks onward in the direction of the step, up to the present.

`history.find` takes the conversation, the words, a direction and where to go on from. It answers a place or none, how far it has looked, and whether that was all.

- **One ask is small.** The host stops at 150 ms of its own time or 8 MB of transcript, whichever is first, and says how far it came, inside a message too: one prompt can be longer than an ask, and is then searched over several, with a word across the cut found once. The app asks on. It shows the share of the conversation searched.
- **Cancelling is not asking again.** No search runs on in the host without an ask, so there is nothing to stop, and a closed bar, a new word or a lost link ends it.
- **It gives way.** It goes in the bulk class of RW7's scheduler, one ask at a time per window, and reads in steps that let the host's other work in between. A keystroke or a Stop beside it stays within RW7's bound.
- **It finds what Find finds.** Both use one function for which words of a row are searched (today's rules, `src/renderer/src/transcript/model/find.ts`: prompts, replies, messages to the person, a call's line; not thoughts and not a command's output). A word found by asking is found again by Find once its place is loaded, and the other way round.
- The rights are P6's, on every ask.

### P8. Opening the very long

Text is bounded today (RW5); events are not. The host sends the light form of every event of the launch, which at 30 MB of dense work is 630 KB and three to four times the target.

**The baseline decides whether anything is built.** RW5's synthetic launch is about three times as dense as real ones of that size. If ordinary work at 30 MB meets one round trip + 300 ms, nothing here changes, since it touches the live path of thirteen readers. The report then gives the dense figure and the paragraph below as what it would take.

**What it would take.** The first answer would carry the newest turns up to a bound on their light form, and a short account of what older still counts now: calls without a result, agents and tasks that haven't ended, what waits, and the open turn's beginning, since the open turn alone can be all of it. The rest would follow after the first paint. RW5's "whole" telling cannot carry it: a transcript already attached takes only what comes after the place it holds, so an older part sent later would be dropped, and replacing instead could undo a request answered meanwhile. It needs an answer that says it is partial, agreed on by both ends with a capability, and an end at one cut that includes what changed meanwhile exactly once. If the baseline asks for it, that is designed here and read by RW10's coordinator before it is built.

### P9. Compatibility

- MAWS's half is one capability a command: `rl2.places` for `history.window`, and one of its own for `history.find`, which lands later. sminos's half is one of its own, on its local connection with MAWS's endpoint, for the statement P6 needs. Neither is judged by a version number.
- **An older MAWS there:** an app session is reached as today, by reading back to the message; so is a terminal session, which until now gave up after 2 s. Both show progress and Cancel, and end in the present. Ended conversations: "‹machine› needs a newer MAWS for this."
- **An older sminos beside a newer MAWS:** everything but ended conversations; the search is told `not covered`.
- **A machine with sminos and no MAWS:** its sessions are listed and nothing of their text can be read from here, as today. A place there says "MAWS isn't running on ‹machine›, so its conversations can't be read from here." sminos alone gets no reader. This is said of a machine MAWS doesn't list. One that is enrolled and on which MAWS isn't running looks from here like one that is switched off, and is waited for, with Cancel.
- **An older app with a newer host** meets nothing new.
- **A machine at rest,** whose engine host is parked, serves places as one at work does: what it offers goes by its own build then, and the ask wakes it.

### Architectural notes (provisional)

- The index already has what the placing needs: a message's first position, a cursor's position, which turns a rewind hid and which messages were dropped (`src/engine-host/fs/history-lookups.ts`, `history-answer.ts`). `around` and `after` are placements beside `before`.
- `src/renderer/src/lane-b/SavedTranscript.tsx` is the model for the far window: a source and key of its own, drawn at rest, `acts="none"`, while the session's own transcript stays attached. The handover can use the scroll place a transcript leaves for its next mount (`scroll-carry.ts`).
- The follower of the branch already keeps the chain of message ids the current branch consists of (`ChainFollower.snapshot().chain`), which is nearer to P3's list than the index's deliveries.
- `session.list`, `session.get` and `session.search` wake a parked engine host. A far window should not need them for each page.
- A host reads a transcript through before it can place anything in it, about 2 s for 300 MB, once.
- The present must be let go of only by its own tab, also while a far window covers it.

## Acceptance & Verification

On hosted machines with synthetic conversations, against a real host process, over the direct route and the relay, for both kinds of session, a Mac host and a Linux host where they can differ. "Quick" is a real 100 Mbit/s and 40 ms there and back; "slow" is 10 Mbit/s and 200 ms. RW5's quick figures had no limit on bandwidth, so both sides are measured anew here.

1. **A far place.** In 30 MB of ordinary and of dense text, a message near the beginning is on screen, marked, within one round trip + 300 ms at the median on the quick route once the host has read the transcript, and no later than the same jump in 3 MB by more than 20%. The bytes that cross stay within the window's bound.
2. **Both ways, while it writes.** From that place, read to the beginning and on to the present while the session goes on writing. The messages seen, in order, are those an independent reading of the file's current branch gives: none twice, none missing, also after branch flips and rejoins, a message rewritten under its own id, a replaced file and an answer that arrives twice. A prompt of 9 MB is read through to its end. A cut link and a host restarted on the way change nothing in that.
3. **The seam.** At the handover the row under the reader's eyes moves by at most 1 px, and the present is the tab's own, with nothing drawn twice in any frame. Where the two sides differ inside (a reply's sibling taken back on one side only, a group with another call in it, a part still in its light form), there is no handover and the window ends as P4 says.
4. **History doesn't act.** An old question, permission, plan and queued message in the window take no press by pointer, keyboard or plugin. A question asked now shows on Back to now and is answered in the present. A message sent from the far window arrives in the present. An agent's transcript and a file opened from it, in a fork and in a cleared conversation, show that conversation's and have nothing to press.
5. **Every row of P2,** each produced for real: rewound, replaced, cleared, an old notification after a clear, sent to the background (before and after it is confirmed), relaunched, forked (a place in the original and one in the fork, on a message both hold), compacted, moved, unknown, cleaned up, in another configuration folder. None shows another message.
6. **Rights.** For each grade, and for each kind: a member who may only list a session, one whose share ended while a window was open and while an answer was being packed, a session made private meanwhile, also during a first long reading, a search and an agent's transcript, one engine id held by two sessions in turn, another member's terminal session on the same machine. No text, snippet, count or different refusal comes out.
7. **Ended.** A terminal session and an app session that ended and left every list, with MAWS's own row of each still there, are read to their beginning by their owner, on a machine enrolled in the owner's name and on one that a certificate alone makes theirs (how a Linux host comes in). So are an app session the person removed from their list and one that ended while MAWS wasn't running. No process of the session starts, and lists, records and rosters are byte-for-byte as before. Each of these is refused, alike and in the same time:
   - by the record: another owner's; one naming the machine and another member; a provisional one, made by a real launch for a member whose binding failed; an unreadable one; none where a membership names someone else;
   - by the machine: two owners; a second who left within the kept states; a second who left long ago but was seen by this version; an org's machine, asked by one of its administrators; A's, taken out and enrolled as B's; a second owner seen only in the middle of a catch-up, or in a branch given up; a delegation that got a second owner and lost them again (a certificate itself names none); an unreadable note; another org;
   - by standing: a member at rest, a session that moved, a former share, an older sminos.
   A session that starts again, or a second owner added, while an answer is being read or packed, sends nothing of it.
8. **Find.** A word said once near the beginning of 30 MB is found and shown without loading what lies between; a word said often is found the same number of times by asking and by loading everything; one that lies across a cut inside a 9 MB prompt is found once; closing the bar stops it. Typing in a terminal beside it stays within RW7's bound.
9. **Nothing got slower.** Opening the live conversation, scrolling up in it, streaming, Send and Stop, before and after on the same rig: no median worse by more than the spread between two runs of the same build. The second judgement's question to sminos is measured on a machine with a few hundred recorded sessions.
10. **Opening the very long** meets one round trip + 300 ms for ordinary work, or the report says what stands in the way and what it would take.
11. **Older peers,** each way of P9.

Pictures, light and dark: the far window with Back to now in its three states, each `gone`, reading, an ended conversation, Find under way.

**How it is shown.** Tests come first for rights, identity, loss and doubling: a generated conversation with appends, rewinds, clears, compactions and restarts between the asks, compared with a full reading of the file. The figures and the journeys come from the RW rigs on hosted runners, as `scripts/ci-gate.sh "$PWD" --gates <groups> --runner macos --lane hosted`. The groups `static`, `unit`, `e2e:remote` and `e2e:transcript` pass; in doperpowers, `ci-gate`.

**Reviews.** One architectural review of this document. The finished branches get `doperpowers:review-code` at `high`.

## Risks & Mitigations

- **A reader wider than the rights.** The index knows other members' conversations. The right is therefore decided in one place, before the index is asked, and acceptance 6 tries to get past it.
- **Two transcripts of one session in one window.** Memory and work double while a far window is open. One window per tab; another place replaces it.
- **Two repositories out of step.** sminos's statement lands first and is unused until MAWS asks for it. Without it only ended conversations are missing.

## Deferred / Out of Scope

- Searching across machines, its ranking and its list: G5. Large results and pictures inside a window: G6.
- Editing, forking or resuming from the far window.
- A list of ended conversations.

## Outcomes & Retrospective

A message far back opens in place, Find goes on past what is loaded, and a conversation that ended can be read. At 30 MB:

| | before | after |
|---|---|---|
| A jump near the beginning, 100 Mbit/s and 40 ms | 1.9 to 2.7 s | 137 to 156 ms |
| Find near the beginning, on the pool | 4.1 s | 0.6 to 0.8 s the first time, then 0.3 to 0.4 s; 2.0 to 3.0 s the first time on a slow machine |
| Find over 10 Mbit/s and 200 ms | not measured | 3.5 to 5.1 s |
| An ended conversation | couldn't be opened | 125 to 165 ms, then 51 to 114 ms a page |

A member who owns nothing asked for ended and live conversations 360 times and was refused every time, alike and in the same time (medians 292.1 to 292.8 ms). Acceptance 10 became [G13](2026-12-30-rw10-g13-first-answer-design.md), whose own Outcomes answer it.

**Not shown as written.** Acceptance 9: opening and paging were measured before and after; streaming, Send and Stop were only played by the scenes, not timed. The figures of Find and of ended conversations come from the Linux pool, not from hosted Macs.

**What it taught.** The design left the opening conditional on a baseline, and the baseline turned it into the larger half of the work: 73 s for 300 MB was found by measuring, not by reading the code.
