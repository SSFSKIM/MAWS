# Messages that wait: report

Delivery 4 of [One intention, one result](2026-12-27-rw6-operations-design.md). It extends the record of [delivery 3](2026-12-27-rw6-intent-report.md), whose rules stand unless this page changes them.

## The page: a message that waits

X is the session's machine, "here" the person's Mac.

### Two more places a message can stand

| Stands | Means | Goes to, and who writes it (main alone) |
|---|---|---|
| `waits` | A person chose "Send when X is back", at most 24 h ago. Nothing of it left. On disk, its words encrypted | `out`, when X is back, before anything leaves · `asks`: X says something doesn't hold, or it is one that asks · `not-sent`: Cancel, its 24 h over, or what this Mac may keep of the session is over |
| `asks` | It came back for the person to decide. Nothing goes by itself any more. On disk, words encrypted | `ready`, by Send (a new press) · gone, by Edit or Dismiss · `waits` again, only where all it said was that X is back and X is gone again within the 24 h; from then on it only ever asks |

A record that waits has, beside delivery 3's fields: `until` (choice + 24 h); the standing's mark; the point the view was given at the press (`name`, `mark`), or null; the name of its words in the store. A record whose words are in the store stays on disk however it stands, until the message is in the conversation or the person takes the words or lets them go. In a later run a `ready` one is `not-sent` again. What came to `asks` once has no point any more, so nothing sends it by itself again, whatever X can do when it is back.

On disk these records are apart from delivery 3's in the same file (`waiting`), with an `out` or `unknown` one in both: a version put back that doesn't know them still knows what may have left, and takes nothing that waits for something it may send.

**When the button is there.** On a `not-sent` line whose reason is that X doesn't answer, while X can't be reached, and only if all of this holds, else the line keeps Send again and Edit:
- the message is text alone: no file, no command (`/`), no shell input, no part of it already in the session, no earlier attempt in doubt;
- the last word X gave on the session's standing, in this run of the app, was "yours alone", with a mark, and that a message may wait for it (`waits`, below). A null X itself said takes the offer away; X going out of reach doesn't. Where X has said nothing in this run, [the copy](2026-12-29-rw5-saved-report.md) this Mac kept of the conversation stands in for it, and the message asks when X is back;
- the Keychain works (asked once, in the background, when such a line first stands).

Send in the composer was closed once X had been out of reach for a minute. It is open now for a message that can wait: the line is where the person decides. For anything else (a command, a file) it stays closed, and Enter says why. A terminal session's Send opens so from the moment the link is lost, since nothing else takes its words.

### Going, for an app session

Main tries when a channel to X stands, for the oldest message of each conversation alone. First it asks X what it states of the session now (`endpoint.stated`, which names no word of the message and needs no open tab); a standing that changed ends it there. Then it is `out` on this Mac's disk before the operation leaves, as every message is, with the name of X's ledger. Until X has named its ledger nothing goes.

One operation, `session.send.waited {appSessionId, text, point, standing, until}`:

1. **X's endpoint**: the sender's rights now; text that begins a command is refused; the standing now is "yours" under the same mark.
2. **X's services**, only if nothing runs the session: under the lock every start takes, that it isn't archived and no other process holds it; it was left at rest (“How a session was left”, below); nothing else would go in with the start (its queue, a first message kept behind a question, a rewind still to be made); the transcript read to its end gives the operation's point; `until` hasn't passed; and once more, that rights and standing hold. Then, and only then, the process is started. A start of someone else's under way: `again`.
3. **The endpoint again**: rights and standing, in the step in which it hands the operation to the engine host, with a time 3 s ahead until which that look counts.
4. **X's engine host** claims it in its ledger, reads the transcript on, and then takes **the one step**, waiting for nothing: the file is still the one read and no longer; the same name and mark; nothing runs, waits, is queued, held or asked here; nothing the engine said is unread; `until` ahead, and not more than 24 h; the endpoint's look still counts; the engine's input takes a line now. Then it writes the message to the engine, as a bound Stop is written: next, and never again after a lost connection.
5. `sent` is said once the engine has begun the message, or names it in a turn; that it is queued in the engine is not enough, for it can still be dropped there. If its process ends first, or it says nothing for a minute, nobody knows. A write that provably put nothing in the engine's input is `again`.

What holds nowhere answers `not-sent` with a word for why, and nothing was written to the engine. Until the step X has the words in no file: one place holds them, this Mac. From the hand-over on X's journal has the message's row, as of any message; X's queue never has it.

The claim is in 4, not before the wake, and while 1 to 3 run X answers a question about the operation with "in progress", not with "never came". So whatever dies before the claim (X's services, X's power) leaves a ledger that proves the operation never came, and the message goes back to `waits` and is tried again as a new operation, checked anew. A process that was started and given nothing leaves the point and the way it was left as they were, so the next try finds them. A crash after the claim is delivery 3's: this Mac asks, and says so if nobody knows.

**How a session was left.** The engine host's point file says it from the moment the conversation is settled, not when the process ends, so nothing has to be written as a machine goes down:

| The session's process | Left | A message that waits |
|---|---|---|
| ended by an idle release, the memory budget, the app's quit or update, or macOS or systemd shutting the machine down | at rest | goes |
| gone with the whole engine host or with the power, while nothing ran | at rest: the conversation is where the person saw it | goes |
| ended by a person's Stop | stopped, and the point has no mark until something is added, as after a rewind; so a message from before the Stop asks, resumed since or not | asks |
| seen to crash at rest: an exit code other than 0, 129, 130 or 143, or a signal other than HUP, INT or TERM | stopped | asks |
| ended in any way while a turn ran or something waited, or left by a MAWS that didn't write this | can't be told | asks |

| X says | Then |
|---|---|
| sent | `landed`. The others that wait for this conversation: `asks` |
| `moved`: another point, or none; something runs, waits or is held; the session is held elsewhere or archived; how it was left can't be told | `asks`: The conversation may have moved on since you wrote this |
| `stopped` | `asks`: The session was stopped on X. Send this now? |
| `start`: it couldn't be started (trust, its folder, its route) | `asks`: X couldn't start the session. Send this now? |
| `late` | `not-sent`: X wasn't back within 24 hours |
| `standing`, or no right to send, or X stated so when asked | `not-sent`: who can use this session has changed. What was kept is deleted |
| `again`: rights moved while it was decided, someone else was starting it, the engine took no line just then; or it never came, said by the ledger named when it left | `waits`, tried again: at once, then after 1, 5, 15 s and each minute |
| not known: the engine host froze for an update, the process ended, the line was cancelled in the engine before it began, a minute's silence, or a write whose end is unclear, all after the step | `unknown`, as delivery 3 |
| X can't take one (its MAWS went back to an older one) | `asks`: X is back. Send this now? |

**One of several.** Only the oldest of a conversation goes. Once it has gone, or came back and is not decided yet, the younger ones ask as X is back. If the person took the oldest away, the next is the oldest.

**No point at the press** (a turn was running, the view hadn't the last row): it waits all the same, and asks when X is back. Nothing is sent to X.

### A terminal session

It waits, and as a channel to X stands it `asks`: "X is back. Send this now?". Send is then an ordinary press. Nothing is sent or looked up by itself.

### Cancel, Edit and going out

- Cancel and Edit of a waiting message change the record in one step, so of them and an attempt one wins: delivery 3's `Run`, up to the step in which a copy would go. They answer `won` only once it is on the disk that it no longer waits. If the disk refuses that and may still have it as one that waits or was on its way, the words' file is taken away instead, so that a crash right after can't send it; the words are then in memory alone, and a quit asks. If neither can be done, nothing is done: the message waits on, and the person reads "This Mac couldn’t save that, so the message still waits".
- Edit leaves the record and the words on the disk, no longer waiting, until the window has them in its box. If the window dies in between, the line is back at the next start.
- Cancel undoes the choice: the line says "Not sent: it no longer waits for X", with the words still in it. Edit puts them in the box.
- "Waits for X until…" is said only after the record and its words are on the disk. The other changes main makes by itself (it came back, its time is over) are said at once and, where the disk refuses them, written again every 5 s; until then the message counts as one a quit would lose, so a quit asks.
- Time is looked at in the step, not by a timer alone: a Mac that slept past `until` sends nothing.

### What is kept, and what takes it away

`<userData>/kept/`: one file for each kept thing, and `key`. Each file: a plain header (kind, machine, session, the standing's mark, the binding below, size, time) and AES-256-GCM over the words with a random key of the store's; the header is authenticated with it. `key` is that random key, sealed by Electron's `safeStorage`, whose own key is in the login Keychain. The directory is kept out of Time Machine.

The *binding* is two digests: of the person (the org, the member, this Mac's device), and of X with its keys now, as the org's state names them, or as the certificates in force do for a machine the state doesn't name. What X stated counts only under the binding there was as it said it: another person, or the same name with another key, starts from nothing. Where certificates have a say in X's key it is checked first, and checked again as the next delegation ends.

| Change | What happens |
|---|---|
| X states "not yours", or another mark: on an open session's feed, and asked for (`endpoint.stated`) for every session something is kept of whenever a channel to X comes up, and every 15 min while it stands | The session's files are deleted at once |
| Signed out, removed, another member, org or device | All files and the key are deleted, and the records with them. One that may have left stays without its words, so that nothing sends it again |
| X's keys changed, or X is no longer in the org | X's files are deleted |
| X ended this Mac's access to the session, or to X | The session's files, or X's, are deleted |
| Any of these found at a start, or heard of during a write | The same: each file names what it was written under. A write that is under way looks again in the step in which its file would take its place, and none starts for a session until its deletions are done |
| `standing: null`, the org's state not read yet, two machines claiming X's name | Kept. Nothing is sent, nothing new is kept |
| X away | Kept. A new message may be kept under the last word X gave in this run, if that was "yours", or under the mark of the copy that is kept, if X gave none |
| The message went, Edit, Dismiss | Its file is deleted |

Deleting the words says nothing of where the message is. One that waited or asked stands `not-sent` with its words in memory, and a quit asks, as delivery 3 has it; one that is `out` or `unknown` stays so.

Nothing goes away by age: a message that came back is kept until the person decides.

**Whose the words are.** A record says under which binding its words were kept, also after their file is gone, and its words are read only once the person signed in is known to be the one who wrote them. For anyone else the record goes, and its words are in no window.

**The list of messages doesn't read.** `intents.json` is set aside as `intents.json.unread`, and the messages are found again from the headers of their files. What had become of them was in the list alone, so each says that nobody knows whether it went, with its words: nothing goes by itself.

**How much and how long.**

| On the disk | Size | Goes when |
|---|---|---|
| `kept/<digest>.kept`, one for a message | its words and about 400 bytes | the table above |
| `kept/key` | under 200 bytes | signed out, another person, or a Keychain that no longer opens it |
| the record in `intents/intents.json`, without the words | about 1 KB | the message landed, or was let go |
| `intents/intents.json.unread` | as the file was | the next time a list doesn't read, which replaces it |

**The Keychain.** Only `safeStorage`'s asynchronous calls are used, which don't hold up the app while macOS asks. Before the first use the store seals and opens a known text, and refuses if that fails or the sealed bytes still hold the text. Locked or denied: nothing is kept and no button is there; words kept before stay, unread, their line says only when they were written, and nothing goes; they are asked for again a minute later at the earliest, so a person who says no isn't asked over and over. The Keychain's key replaced: the store's key can't be opened, so the files are of no use and are deleted; those messages say that their words can't be read any more. Nothing is ever written unencrypted instead.

### What X states

`session.stated` gets `waits: true` where a message may wait for the session: a terminal session, or an app session whose engine host can take the operation. Main keeps the last word X gave on standing and point beside what stands now, since a machine that is away states nothing. The point at the press is that last one, if the view was given its row: the window tells the uuids it was given last.

### What each reader shows

| Stands | The line: the words, and | Buttons |
|---|---|---|
| `not-sent`, X doesn't answer, and it can wait | Not sent: X doesn't answer | Send when X is back, Edit |
| `waits` | Waits for X until tomorrow, 2:05 PM | Cancel, Edit |
| `asks` | The conversation may have moved on since you wrote this · X is back. Send this now? · The session was stopped on X. Send this now? · X couldn't start the session. Send this now? | Send, Edit |
| `not-sent`, after waiting | Not sent: X wasn't back within 24 hours · Not sent: who can use this session has changed · Not sent: it no longer waits for X | Send again or Send when X is back, Edit |
| words not readable | A message from Oct 6, 2:05 PM | Cancel, or Dismiss |

A surface with no box has Dismiss for Edit, as before.

**From outside.** A session with a message that came back and isn't decided carries the mark that a session needing the person has, wherever its row in the sidebar, on a project's card or on the Fleet page, its tab, its hover card or Open conversation draws one, with the words "Message not sent". It goes when the person sends, edits or dismisses the message. The sheet's overview, Peers, the palette and the resume chooser have no such mark. A request or an error of the session itself is shown first. It is this Mac's knowledge alone: the session doesn't move to Needs attention, no count changes, and no other machine hears of it.

### What it can't do

- Between the last look and the engine: output the engine has written and this process hasn't read, and a row another program adds in that same instant. The spec names this limit.
- A right withdrawn in the last moment, on the way from X's endpoint to its engine host, is not seen. That is milliseconds, and never more than the 3 s for which the endpoint's look counts.
- X's clock may be up to a minute off this Mac's (beyond that X refuses every act), so the 24 h end up to a minute early or late.
- A crash of X's engine host just after it wrote the message: this Mac says that nobody knows, though the row may be there to see.
- After a restart of the app with X away, the standing isn't known until X was seen once, so a new message has no button until then, unless this Mac kept a copy of the conversation (above). Messages that wait already are not affected.
- A session that is in no list any more has no row to carry the mark, so nothing says that its message came back until the session is opened.

### A machine on an older MAWS

Nothing waits for it, because it can't say that a message may (`rl2.waited-sends`, `engine.waitedSends`). While it is out of reach a message to it says "Not sent: X doesn't answer" with Send again and Edit, as before this delivery, and Send in the box is closed after a minute, as before. If X's MAWS went back to an older one while a message waited, the message asks as X is back: "X is back. Send this now?". An older app on this Mac takes nothing that waits for something it may send; what may have left it still knows. With an sminos on X that doesn't count changes of owners and shares (before 1.150.0's), X can't tell whose a session is, so none of its sessions has the button.

## Acceptance 4, case by case

A message waits; the machine is away; the thing named happens; the machine is back. "Main" is `src/main/intents/waits.test.ts` (the Mac over a machine that answers in one step), "engine host" `src/engine-host/waited.test.ts`, "services" `src/services/sessions/waited.test.ts`, "endpoint" `test/endpoint/waited.test.ts`.

With a real link (two built apps, the relay, X's own services and engine host, and a replayed engine) only the first row is in the suite. The turn in between was also played that way, once, for the pictures, and its scene is not kept. Every other row is unit tests alone, and none was played with a live engine.

| In between | What happens | Started | Where it is checked |
|---|---|---|---|
| nothing | sent once, its words deleted | once | all four, and `e2e/remote.spec.ts` ("U9 A4") through two built apps |
| nothing, and the app was quit and opened again, no tab open | sent once | once | main |
| nothing, and the engine host crashed between the wake and the hand-over | the ledger proves it never came; sent once by the next try | once more | main; engine host, services |
| a turn, or another waiting message that went | asks: may have moved on | no | main; engine host |
| `/clear`, a rewind | asks: may have moved on | no | main; engine host (the name changed) |
| a Stop, also with the session resumed since and nothing written | asks | no | main; engine host (the mark is cut) |
| a share, also one taken back | not sent, words deleted from the disk | no | main; services; endpoint |
| a new enrollment of X, of this Mac, another person | not sent, or gone with its person; words deleted | no | main |
| 24 h | not sent: wasn't back within 24 hours | no | main; services; engine host |

## What RW5's saved conversation takes from the store

`src/main/keep` is one store for more than messages: `kind` in the address tells them apart, and the rule of who may have something kept is its own (`createKept`), not the caller's.

- Give each saved conversation its own `kind`, `id: ''`, and `put` it under what `kept.under(machine, session)` says at that moment; null means that nothing may be kept. `put` looks again as the file takes its place.
- One file for each entry, so replacing or deleting one of 1 MB touches no other. `drop(which)` deletes by machine, session or age, off the headers alone; a header has the entry's size and time, so 30 entries and 32 MB can be bounded without opening one. The bound itself is RW5's to write: nothing in the store goes by age or number.
- `read` hands out nothing before the login Keychain opened the store's key, and says `locked` while it can't. Wait for `kept.mine(header.binding)` to be true before showing anything: that is the check that the person signed in is the one it was kept for. `kept.stands` says `unknown` until the machine spoke in this run; whether a copy may be shown then is RW5's decision, and the spec's text on it is the one to follow.
- What is deleted under the rule is told through `onLost` and `onCleared`; a view that shows a copy closes on them.
- `follow` or a kept entry is enough for a session's machine to be asked at each connection and every 15 minutes.
- Values are held whole in memory while they are sealed or opened. That is right for 1 MB, not for 100.
