# Long conversations: a place, and the window around it

> **Parent:** [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), child G4, owner of contract X9; it uses X4, X6 and X8. Work in sminos lands in doperpowers under the same id. G5 (search across machines) builds on the place this document defines.

## Purpose

A person can go to any message of any conversation they may read, however long it is and wherever it runs, and see it within about the time an ordinary opening takes. They read on from there in both directions, find a word said near the beginning, and return to the present, while the session goes on writing. A conversation whose session ended last week and is in no list opens the same way, for reading.

Today this costs everything that lies between. A jump or Find loads each page from the end back to the message. For a terminal session a jump gives up after 2 s and says the message is missing, though it is only older than what is loaded. A conversation that left the lists cannot be opened at all.

To see it: open a 30 MB conversation on another machine, press a search hit from its first hour, read on towards today until the live conversation takes over under your eyes, and press "Back to now" from anywhere on the way.

## Progress

- [ ] Baseline measured: opening, live scrolling, a far jump, Find near the beginning, paging back.
- [ ] Architectural review folded; read by RW10's coordinator before the build.
- [ ] sminos: what it can prove of a session that ended.
- [ ] MAWS, the host's half and the client's one way to a place.
- [ ] MAWS, Find past what is loaded, and ended conversations.
- [ ] The opening of the very long, as the baseline decides.
- [ ] After-figures, whole-branch review, pull requests.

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

Existing callers that hold only an app session and a message (a notification, a scheduled row, a request card) are given the conversation by the host that answers, from the record as it stands, and their answer names it.

### P2. What a place comes to

**[binding — "somewhere else, silently" is never an answer]** The host judges the place against the current branch at the time of the ask.

| What happened | Answer | What the person sees |
|---|---|---|
| It is there | `window` | The message, marked, in the far window or in the present |
| A rewind took it off the branch | `gone: rewound` | "This message was taken back. It isn't in this conversation any more." |
| The session was cleared, or a new launch began another conversation | `gone: moved-on` for the session's tab; the place still names the earlier conversation | "This session has started over since. The message is in its earlier conversation", with Open where P6 lets the reader have it |
| The session was resumed and the message is still on the branch | `window` | As if nothing had happened |
| The conversation was forked | The place stays in the conversation it names | The original. The fork has places of its own, also where it copied the message |
| Compaction | `window` | The message, and the compaction's line where it stands. Compaction removes nothing from the transcript |
| The session moved to another machine | `gone: elsewhere`, naming the machine only to a reader who sees the session listed there | The app asks that machine once, for the same conversation and message, and says which machine answered. Otherwise "This conversation has moved" |
| The id is in no message of that conversation | `gone: absent` | "This message isn't in this conversation any more." |
| The transcript was cleaned up | `gone: cleaned` | "This conversation's history is no longer kept on ‹machine›." |
| The host has no reading of that transcript (it lies in another Claude configuration folder than the one MAWS reads there) | `unread`, only to a reader who may read it | For a session that is there, the app reads back to the message in the present, with progress and Cancel. For an ended one, `unavailable` |
| The host is still reading the transcript for the first time | `reading`, with the share read | Progress, and Cancel |
| The reader may not read it, or there is none | `unavailable`, one answer for both | "This conversation can't be opened." |

The parent says that a new launch makes a place say it is gone. This is read as a launch that begins another conversation. One that continues the same transcript leaves the message where it was, and calling it gone would be untrue.

`gone` is said where the person is; nothing opens and nothing scrolls. A place already loaded in the present needs no ask and is gone to there, as today.

### P3. The far window

**[binding — the parent's "a bounded window that continues in both directions without a gap or a double"]** A place that is not loaded opens as a window of its own over the transcript. It is never spliced into the present. The present stays attached underneath and goes on hearing the session.

*Why not one list with a hole in it:* the present's state answers what runs, what waits and which agents live. An old stretch put before it would bring in tasks that began there and ended inside the hole, and those would read as running. A hole also has to be closed from both sides while both are being written.

**The host's answer.** `history.window` takes the conversation and either a place (`around`), or an edge of an earlier answer (`before` or `after`), with a byte bound. It answers whole turns, the edges for the next ask or null where the conversation begins or ends, and a `branch` mark. The rules:

- Every answer is cut from one ordered list, the host's index of the transcript. An edge names the first or last event of the answer, and the next answer begins right beside it. So two answers never overlap and never leave anything out, whatever is appended meanwhile.
- A turn is cut only where it alone is past the bound. An item that alone passes it is left out and named, as history answers do today.
- Messages off the current branch are left out. The rewind's own line stays.
- `branch` names the host's reading of the file and the branch as that reading has it. It changes when a rewind or a retraction changes what an earlier answer held, and when the host has read the file anew (after a restart), since the order of a new reading may differ. A client that receives another one than it holds discards the window's pages and asks `around` the message the reader is looking at. If that message is gone, what is drawn stays, under the words of P2, with Back to now.
- An edge the host no longer knows is answered so, and the client does the same.

**One reader for both kinds.** MAWS's own host answers, by its index of the transcript. It already draws a terminal session that way on the session's own machine, and its index covers every transcript of the configuration folder it reads, whoever started the session. sminos's plane keeps serving the present of a remote terminal session unchanged. A second reader in sminos would mean two rules for what is on the branch and where a turn ends, and Find, jump and search would then differ by kind.

### P4. Where the far window meets the present

**[binding — the person asked to read on, not to change views]**

Rows are named alike in both forms: a prompt, a reply, a thought, a call and a turn's line carry the engine's own ids whether they were read from the transcript or heard live (`src/renderer/src/transcript/model/keys.ts`). Rows without one (some boundaries, errors) are never used to join.

- As the reader moves towards the present, the window's pages come to hold rows the present holds too. Both lists have those rows, but only one list is on screen, so nothing is drawn twice.
- When the first row in view that can be joined on is also drawn in the present, and all after it is, the present takes the window's place on screen: at that row, the same distance into it. The person sees the scroll go on. The far window is then let go.
- If the present holds that stretch only in its light form, the content is read first and the handover waits for it.
- **Where no row can be joined on** (the present was rewound past it, or shows something the transcript does not have yet), the window reads to the last thing written. Under its last row stands "The conversation goes on now", which is Back to now. It is never joined by guess.
- **For a moment the two can disagree.** MAWS's index takes a rewind from its marker, sminos's plane from the next message written. Between them a terminal session's present may still show what the window says was taken back. A message on screen in the present is gone to there. No handover happens on a row that either side has off its branch, and the next message settles it.
- Handover happens only while the reader moves towards the present, never under someone who is reading or selecting.

### P5. Nothing in the far window acts

**[binding — an old question pressed as if it were new reaches a process it was not meant for]**

- Questions, permissions, plans, dialogs, queued messages, Stop, Undo, Edit and Rewind are drawn as history, without their controls. A call without a result reads as not finished then, never as running. The window's key is no session's key, so no row in it can look up what waits now.
- What reads stays: copying, opening a file or a link, opening a result, an agent's past transcript.
- The composer, the approvals, the panels and the session's state belong to the present throughout. Sending returns to the present, where the sent message appears.
- "Back to now" stands on the window at all times, for a live session. It says **New messages** once something was added since the person left, and **Waiting for you** when the session asks something; the second outranks the first. One press returns to where the present was, or to its end if the person was following it.
- For an ended conversation there is no Back to now and no composer. The heading says that it ended, when, and on which machine.

### P6. Who may read

**[binding — X8: judged for what is sent; a wider reader must not widen a right]** MAWS's index knows every transcript in its folder, other members' among them. That is not a right to any of them.

**A conversation whose session is there.** The host finds which session holds the conversation now, by its engine id. For a terminal session the right is judged on that session's own sminos record, by the way that already serves a terminal session's files (`TERMINAL_ROWS`, `src/endpoint/offers.ts`). For an app session it is judged as `session.events` is. Reading needs `view`. It is judged on the ask and again when the answer is about to leave, after any packing: same member and device, same holder, same conversation, same policy. If any of them changed, the answer is `unavailable` and carries nothing. While a session moves between holders and the host cannot say whose the text is, it is withheld.

**A conversation whose session has ended.** All of these hold, or the answer is `unavailable`:

1. sminos states that the session ended: its last membership ended by retirement, no membership is in effect or unread, and no process has it. The endpoint's own `gone` is no proof; it is also sent for a policy that could not be read and for a change of kind.
2. No session of the machine, running or resting, hidden or listed, claims the conversation.
3. The record sminos keeps of who owned it is read strictly, and either
   - it is final and its owners, resolved now, include the reader; or
   - it names no one but the machine, and the machine is the reader's alone (below); or
   - there is no record at all, the machine is the reader's alone, and nothing else on it says that someone else ran the session: no published membership and no note of who had it started names another member.

**"Theirs alone" is X8's test, `theirsAlone`, used here and not made again** (`src/endpoint/whose-session.ts` and `docs/protocol/whose-session.md`, built by G1): what hangs on an app session's earlier engine session after a `/clear` needs the same one. It is judged from what the machine holds at the moment of reading. It has one owner by name, the reader, and no org state it still keeps (the last 30 days) shows another. An org's machine is nobody's alone, also with one administrator. What can't be told is no. It is no right of its own: only a record that names nobody asks for it, and a session's absence from the endpoint's list is not such a record.

**The mark, which this child adds to that test.** From this version on, the endpoint writes one lasting note on its own disk the first time it sees another owner of this machine in an org state, or this machine enrolled in another org. It is written before anything is answered on that state, says only that this was so, and is never taken back. With it, or where it can't be read, records that name nobody are not covered.

*The limit, ruled as acceptable:* a member who left before the kept states began, and before this version ran, and whose ended session names nobody, is not detected. The history could be read back from the hub, but it buys too little. Someone else's session that sminos knows of names them, and that always wins. What names nobody was run at the machine itself, whose files its sole owner can read anyway.

**Not covered.** Where the record names nobody and the machine is not the reader's alone, the conversation is `unavailable` and the machine's older conversations are `not covered`. A record that names someone else always wins, over the machine's owner too.

A record that cannot be read, or that is provisional and names someone, proves nothing. Shares and visibility are not looked at: a share ended with its session. Being the machine's administrator is not owning it.

**sminos's half is a read of what it has already recorded.** Asked for one conversation by its id, it states whether the session ended, whether its record is final, provisional, missing or unreadable, and whom the record names. It makes, renews and repairs no record for the ask. It answers MAWS's endpoint on the same machine alone; the endpoint judges, and passes on nothing of the statement but the conversation itself, to a reader of rule 3. It ships with a version of its own and lands before MAWS reads it.

**Reading wakes nothing and lists nothing.** No engine of the session starts, no session is resumed, no member or listing is made, and nothing is written to the session's records. MAWS's own reading process may be started for it, as for any read today. There is no command that lists ended conversations; one is reached by a place.

**What the search is told.** The host can say of its older conversations `covered` or `not covered`, for G5 to show; a machine where sminos knows of further configuration folders is `not covered`. It says it for the machine, never for a conversation, and it gives no count: a member who may not read one is not told that it exists.

**What is no secret stays so.** `unavailable` is one answer, in the same shape, for a conversation that does not exist, one that is not the reader's, and one the host is not sure of.

### P7. Find past what is loaded

**[binding on its bounds; the parent's X6]** Find counts and marks what is loaded, as today. Past that, "Search earlier messages" asks the host for the next match and goes to its place, instead of loading what lies between. Reaching the last match of a far window asks onward in the direction of the step, up to the present.

`history.find` takes the conversation, the words, a direction and where to go on from. It answers a place or none, how far it has looked, and whether that was all.

- **One ask is small.** The host stops at 150 ms of its own time or 8 MB of transcript, whichever is first, and says how far it came. The app asks on. It shows the share of the conversation searched.
- **Cancelling is not asking again.** No search runs on in the host without an ask, so there is nothing to stop, and a closed bar, a new word or a lost link ends it.
- **It gives way.** It goes in the bulk class of RW7's scheduler, one ask at a time per window, and reads in steps that let the host's other work in between. A keystroke or a Stop beside it stays within RW7's bound.
- **It finds what the person would see.** The host looks in the texts Find draws from: prompts, replies, messages to the person, thoughts, a call's line, a command's output as far as it is drawn. A hit that the drawn window does not show (cut text, a hidden middle) is passed over and the search goes on, in the same press.
- The rights are P6's, on every ask.

### P8. Opening the very long

Text is bounded today (RW5); events are not. The host sends the light form of every event of the launch, which at 30 MB of dense work is 630 KB and three to four times the target.

**[binding — what is shown first must not depend on how much came before]** The first answer carries the newest turns up to a bound on their light form, and with them whatever older still counts now: the open turn, calls without a result, agents and tasks that have not ended, what waits. The rest of the light form follows by itself, after the first paint, in the bulk class, and is taken as RW5's "whole" telling, which every reader of a launch already answers. Until it is there, a panel that needs the older part says that it is loading and never "none".

**This part is built only if the baseline asks for it.** RW5's synthetic launch is about three times as dense as real ones of that size. If ordinary work at 30 MB meets one round trip + 300 ms, the change is not made, since it touches the live path of thirteen readers. The report then gives the dense figure and this paragraph as what it would take.

### P9. Compatibility

- MAWS's half is one capability, `rl2.places`, listed when both commands are served. sminos's half is one of its own, on its local connection with MAWS's endpoint, for the statement P6 needs. Neither is judged by a version number.
- **An older MAWS there:** an app session is reached as today, by reading back to the message; so is a terminal session, which until now gave up after 2 s. Both show progress and Cancel, and end in the present. Ended conversations: "‹machine› needs a newer MAWS for this."
- **An older sminos beside a newer MAWS:** everything but ended conversations; the search is told `not covered`.
- **A machine with sminos and no MAWS:** its sessions are listed and nothing of their text can be read from here, as today. A place there says "MAWS isn't running on ‹machine›, so its conversations can't be read from here." sminos alone gets no reader.
- **An older app with a newer host** meets nothing new.

### Architectural notes (provisional)

- The index already has what the placing needs: a message's first position, a cursor's position, which turns a rewind hid and which messages were dropped (`src/engine-host/fs/history-lookups.ts`, `history-answer.ts`). `around` and `after` are placements beside `before`.
- `src/renderer/src/lane-b/SavedTranscript.tsx` is the model for the far window: a source and key of its own, drawn at rest, `acts="none"`, while the session's own transcript stays attached. The handover can use the scroll place a transcript leaves for its next mount (`scroll-carry.ts`).
- `session.list`, `session.get` and `session.search` wake a parked engine host. A far window should not need them for each page.
- A host reads a transcript through before it can place anything in it, about 2 s for 300 MB, once.
- The present must be let go of only by its own tab, also while a far window covers it.

## Acceptance & Verification

On hosted machines with synthetic conversations, against a real host process, over the direct route and the relay, for both kinds of session, a Mac host and a Linux host where they can differ. "Quick" is a real 100 Mbit/s and 40 ms there and back; "slow" is 10 Mbit/s and 200 ms. RW5's quick figures had no limit on bandwidth, so both sides are measured anew here.

1. **A far place.** In 30 MB of ordinary and of dense text, a message near the beginning is on screen, marked, within one round trip + 300 ms at the median on the quick route once the host has read the transcript, and no later than the same jump in 3 MB by more than 20%. The bytes that cross stay within the window's bound.
2. **Both ways, while it writes.** From that place, read to the beginning and on to the present while the session goes on writing. The messages seen, in order, are the conversation's: none twice, none missing. A cut link and a host restarted on the way change nothing in that.
3. **The seam.** At the handover the row under the reader's eyes moves by at most 1 px, and the present is the tab's own, with nothing drawn twice in any frame. With no row to join on, the window ends as P4 says.
4. **History doesn't act.** An old question, permission, plan and queued message in the window take no press by pointer, keyboard or plugin. A question asked now shows on Back to now and is answered in the present. A message sent from the far window arrives in the present.
5. **Every row of P2,** each produced for real: rewound, cleared, relaunched, forked (a place in the original and one in the fork, on a message both hold), compacted, moved, unknown, cleaned up, in another configuration folder. None shows another message.
6. **Rights.** For each grade, and for each kind: a member who may only list a session, one whose share ended while a window was open and while an answer was being packed, a session made private meanwhile, one engine id held by two sessions in turn, another member's terminal session on the same machine. No text, snippet, count or different refusal comes out.
7. **Ended.** A terminal session and an app session that ended and left every list are read to their beginning by their owner. No process of the session starts, and lists, records and rosters are byte-for-byte as before. A former share, another owner's record, a provisional record, an unreadable one, a machine with two owners, one whose second owner left within the kept states, one whose second owner left long ago but was seen by this version, one enrolled anew in another org, an unreadable mark, no record where a membership names someone else, and an older sminos are each refused alike. A second owner added while a window is open ends it at the next ask.
8. **Find.** A word said once near the beginning of 30 MB is found and shown without loading what lies between; closing the bar stops it. Typing in a terminal beside it stays within RW7's bound.
9. **Nothing got slower.** Opening the live conversation, scrolling up in it, streaming, Send and Stop, before and after on the same rig: no median worse by more than the spread between two runs of the same build.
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

Pending.
