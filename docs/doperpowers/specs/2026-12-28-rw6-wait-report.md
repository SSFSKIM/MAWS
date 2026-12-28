# Messages that wait: report

Delivery 4 of [One intention, one result](2026-12-27-rw6-operations-design.md). It extends the record of [delivery 3](2026-12-27-rw6-intent-report.md), whose rules stand unless this page changes them.

## The page: a message that waits

X is the session's machine, "here" the person's Mac.

### Two more places a message can stand

| Stands | Means | Goes to, and who writes it (main alone) |
|---|---|---|
| `waits` | A person chose "Send when X is back", at most 24 h ago. Nothing of it left. On disk, its words encrypted | `out`, when X is back, before anything leaves · `asks`: X says something doesn't hold, or it is one that asks · `not-sent`: Cancel, its 24 h over, or what this Mac may keep of the session is over |
| `asks` | It came back for the person to decide. Nothing goes by itself any more. On disk, words encrypted | `ready`, by Send (a new press) · gone, by Edit or Dismiss · `waits` again, only where all it said was that X is back and X is gone again within the 24 h |

A record that waits has, beside delivery 3's fields: `until` (choice + 24 h); the standing's mark; the point the view was given at the press (`name`, `mark`), or null; the name of its words in the store. A record whose words are in the store stays on disk however it stands, until the message is in the conversation or the person takes the words or lets them go. In a later run a `ready` one is `not-sent` again.

**When the button is there.** On a `not-sent` line whose reason is that X doesn't answer, while X can't be reached, and only if all of this holds, else the line keeps Send again and Edit:
- the message is text alone: no file, no command (`/`), no shell input, no part of it already in the session, no earlier attempt in doubt;
- the last word X gave on the session's standing, in this run of the app, was "yours alone", with a mark, and that a message may wait for it (`waits`, below). A null X itself said takes the offer away; X going out of reach doesn't;
- the Keychain works (asked once, in the background, when such a line first stands).

Send in the composer was closed once X had been out of reach for a minute. It is open now for a message: the line is where the person decides.

### Going, for an app session

Main tries when a channel to X stands, for the oldest message of each conversation alone. It is `out` on this Mac's disk before the operation leaves, as every message is.

One operation, `session.send.waited {appSessionId, text, point, standing, until}`:

1. **X's endpoint**: the sender's rights now; text that begins a command is refused; the standing now is "yours" under the same mark.
2. **X's services**, only if nothing runs the session: under the lock every start takes, that it isn't archived and no other process holds it; it was left at rest (its last process ended by an idle release, the memory budget or the app's own quit, not by a Stop, a crash or its own exit); its queue is empty; the transcript read to its end gives the operation's point; `until` hasn't passed. Then, and only then, the process is started.
3. **The endpoint again**: rights and standing, in the step in which it hands the operation to the engine host.
4. **X's engine host** claims it in its ledger, checks everything it can (the point, at rest, the time), saves the entry its queue needs after a crash, and then takes **the one step**: the transcript read on to its end; then, waiting for nothing, that the file is still the one read and no longer; the same name and mark; nothing runs, waits, is queued, held or asked here but this message; `until` ahead, and not more than 24 h; then it writes the message to the engine.

What holds nowhere answers `not-sent` with a word for why, and nothing was written to the engine.

The claim is in 4, not before the wake. So whatever dies before it (X's services, X's power) leaves a ledger that proves the operation never came, and the message goes back to `waits` and is tried again as a new operation, checked anew. A crash after the claim is delivery 3's: this Mac asks, and says so if nobody knows; X's queue shows the message as uncertain and sends nothing by itself.

| X says | Then |
|---|---|
| sent | `landed`. The others that wait for this conversation: `asks` |
| `moved`: another point, or none; something runs, waits or is held; the session is held elsewhere or archived; how it was left can't be told | `asks`: The conversation may have moved on since you wrote this |
| `stopped` | `asks`: The session was stopped on X. Send this now? |
| `start`: it couldn't be started (trust, its folder, its route) | `asks`: X couldn't start the session. Send this now? |
| `late` | `not-sent`: X wasn't back within 24 hours |
| `standing`, or no right to send | `not-sent`: who can use this session has changed. What was kept is deleted |
| `again`: rights moved while it was decided; or it never came | `waits`, tried again: at once, then after 1, 5, 15 s and each minute |
| not known | `unknown`, as delivery 3 |
| X can't take one (its MAWS went back to an older one) | `asks`: X is back. Send this now? |

**One of several.** Only the oldest of a conversation goes. Once it has gone, or came back and is not decided yet, the younger ones ask as X is back. If the person took the oldest away, the next is the oldest.

**No point at the press** (a turn was running, the view hadn't the last row): it waits all the same, and asks when X is back. Nothing is sent to X.

### A terminal session

It waits, and as a channel to X stands it `asks`: "X is back. Send this now?". Send is then an ordinary press. Nothing is sent or looked up by itself.

### Cancel, Edit and going out

- Cancel and Edit of a waiting message change the record in one step, so of them and an attempt one wins: delivery 3's `Run`, up to the step in which a copy would go. They answer `won` only once it is on the disk, and if the disk refuses the record, once its words are gone from it: a crash right after can't send it.
- Cancel undoes the choice: the line says "Not sent: it no longer waits for X", with the words still in it. Edit puts them in the box.
- "Waits for X until…" is said only after the record and its words are on the disk.
- Time is looked at in the step, not by a timer alone: a Mac that slept past `until` sends nothing.

### What is kept, and what takes it away

`<userData>/kept/`: one file for each kept thing, and `key`. Each file: a plain header (kind, machine, session, the standing's mark, the binding below, size, time) and AES-256-GCM over the words with a random key of the store's; the header is authenticated with it. `key` is that random key, sealed by Electron's `safeStorage`, whose own key is in the login Keychain. The directory is kept out of Time Machine.

The *binding*: the org, the member, this Mac's device, X and X's keys in the org's state.

| Change | What happens |
|---|---|
| X states "not yours", or another mark | The session's files are deleted at once |
| Signed out, removed, another member, org or device | All files and the key are deleted, and the waiting records with them |
| X's keys changed, or X is no longer in the org | X's files are deleted |
| X ended this Mac's access to the session | The session's files are deleted |
| Any of these found at a start, or heard of during a write | The same: each file names what it was written under. A write that is under way looks again in the step in which its file would take its place, and none starts for a session until its deletions are done |
| `standing: null`, X away, the org's state not read yet | Kept. Nothing is sent, nothing new is kept |
| The message went, Edit, Dismiss | Its file is deleted |
| It came back and nobody looked for 30 days | Its file and record are deleted |

A message whose words were deleted this way stands `not-sent` with its words in memory, and a quit asks, as delivery 3 has it.

**The Keychain.** Only `safeStorage`'s asynchronous calls are used, which don't hold up the app while macOS asks. Before the first use the store seals and opens a known text, and refuses if that fails or the sealed bytes still hold the text. Locked or denied: nothing is kept and no button is there; words kept before stay, unread, their line says only when they were written, and nothing goes. The Keychain's key replaced: the store's key can't be opened, so the files are of no use and are deleted; those messages say that their words can't be read any more. Nothing is ever written unencrypted instead.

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

### What it can't do

- Between the last look and the engine: output the engine has written and this process hasn't read, and a row another program adds in that same instant. The spec names this limit.
- A right withdrawn while the operation is on its way from X's endpoint to its engine host, milliseconds, is not seen.
- After a restart of the app with X away, the standing isn't known until X was seen once, so a new message has no button until then. Messages that wait already are not affected.
- The line is under its conversation. With the session not open, nothing else says that a message came back.
