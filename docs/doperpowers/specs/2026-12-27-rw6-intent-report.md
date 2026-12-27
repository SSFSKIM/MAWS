# The intention and its line: report

Delivery 3 of [One intention, one result](2026-12-27-rw6-operations-design.md).

## The record, as designed before building

Main keeps one record for each message a person sends, in `src/main/intents/`. Everything on screen reads it. X is the session's machine. Three things are kept apart in it: what became of the press (`stands`), which stored draft its words are (`draft`), and whether a line is drawn, which is a window's own matter and proves nothing.

**Fields.** `id` (made at the press), `kind` (message, stop, answer), `to` (the session's address), `pressedAt`, the conversation it was pressed in (engine session id where the window knew one), `draft` (the version that holds exactly these words, reserved at the press, or null), `doubt` (an earlier attempt of these words may have arrived), its last attempt (operation id and time, command, executor, ledger name; for this Mac's terminals the delivery key; or `plain`: one no ledger can answer for), and `stands`. Only in memory: the words, and whether the machine is being asked.

**On disk** (`intents/intents.json` in the profile, replaced whole): never the words. Written before anything of the message leaves main. For another machine it is synced to the disk first; for this Mac's sessions it is written and not synced, which takes about a millisecond and outlives a crash of the app (after a power loss the ledger on this Mac may have lost as much).

| Stands | Means | Goes to, and who writes it (always main) |
|---|---|---|
| `ready` | Pressed. Nothing of it can have left. Files go up to another machine, the session is started, or the connection is waited for, at most to 5 s after the press. Not on disk | `out`, before anything leaves · gone, by Cancel or because the window took the words back (nothing was tried) · `not-sent`: no connection in time, a refusal before anything left, the window went away before it handed the message over |
| `out` | A copy may leave, or may have left. Only asked about from here on | `landed` · `taken` · `not-sent`: the machine refused it, or its named ledger proves it never came · `unknown`: nobody can say (other ledger, unwritten, past 23 h, refused to say, a `plain` attempt whose answer was lost) · `out` with a new attempt, by itself: the proof, and still within 5 s of the press (delivery 1's rule) |
| `taken` | A terminal's bridge has it; it is not in the conversation yet | `landed`, when it entered · `not-sent`, when the bridge refuses it (`moved` with a successor key follows that key instead) · `unknown`, when nothing is left that would know |
| `landed` | In the machine's own queue, or handed to its engine, or entered | gone, once its draft is cleared and a window has it in the conversation or the queue |
| `not-sent` | Nothing ran and nothing will. Not on disk | `ready` by Send again (a new press) · gone, by Edit |
| `unknown` | Final | `ready` with `doubt` by Send again, which a person asks for after being told · gone, by Dismiss |

A record with `doubt` stays on disk as `unknown` until its new attempt goes out, and goes back to `unknown` if that one is cancelled or not sent: what is not known of the first does not become "not sent" because the second did not go.

**One decider.** All of this is one object in main, and each change is one synchronous step, so of two that exclude each other one is refused and says so:

- *Cancel against going out.* An act waits in the link's table. Before each copy the table awaits the record's write (`out`, with this attempt), then looks again, in the step in which it sends: whether the act was withdrawn, whether its time ran out, which channel is current. One write is out at a time, so a channel that changes meanwhile sends one copy. Cancel withdraws the act while no copy has gone, and answers `won`; otherwise it answers that it lost, and the line says "It had already gone out". A write that fails sends nothing: `not-sent`.
- *A message that waits its turn* behind another one is withdrawn the same way, by Cancel or at the end of the grace, and is passed over when its turn comes.
- *Files to a terminal of this Mac* go into the session by themselves, before the text. The first of them makes the record `out` (`plain`), so Cancel loses from there. If the text then fails, what is left to send is what the line offers.
- *Pressed twice.* The words leave the box as the line takes them. A second press on the same draft version (another box or window) joins the record that stands. Equal words typed again are another version, so two messages.
- *Send again against Edit or Dismiss, or pressed twice.* Main takes the first.

**After a quit** main reads the file. Each `out` is asked about by its last attempt, over the link or from this Mac's ledger, until an answer or the horizon; a `plain` one is `unknown`. A link that closed (a quit, a sign-out) proves nothing, so its messages stay `out` and are asked about on the next link. `taken` goes on being asked: sminos answers a later query of such a send with what the session said since (its `sends-entered`), and this Mac's services keep the fate of a delivery for a day. `unknown` stands. `landed` stands until its draft is cleared.

**This Mac's own sessions** take the same path. Their messages go to the engine host as claimed operations (`host.op`), and to the services for terminals (`machine.op`), which is what a message from a phone already does; so this Mac's ledgers can be asked as X's are. Where that can't be (a session without an engine id yet, an older daemon) the attempt is written as `plain` and goes as before. A claimed attempt that was refused before it ran (the ledger closed) becomes a `plain` one, written first; one that timed out or lost its host never does.

**Conversation.** An attempt goes only if the session's engine id is still the one shown at the press, where both are known (a `/clear` changes it, a restart does not). Otherwise `not-sent`: "the conversation was cleared". The rest waits for delivery 2's statements.

**Stop and answers** to another machine get a record (`out`, then gone at their end), so that after a quit or a reload main goes on asking and the window says the outcome in delivery 1's words. They wait for no connection: with none they are refused at once. On this Mac they get none: the request or the turn itself shows what became of them when the app is back.

### Where the words are

- To 300 ms after the press they stay in the box, which takes no typing, as today. An ordinary send is in the conversation by then: the box empties and no line is ever drawn.
- After that they stand in the line above the composer, and the box is free. The box and the line change in one step. The line goes in the step in which the transcript has the message's row, or the queue above the box lists it. A message of which the machine knows but the view does not yet (the view is behind or cut off) keeps its line; when the view is current and has shown no row for 10 s (a command that leaves none), the line goes.
- The stored draft is not marked, so no other device sees a change. At the press the record names the version the box's words are stored under. If they are not stored yet, the window makes up the version, tells the record first and stores them under it, so whichever of the two lands, the next box knows whose words they are.
- **A version a record names is not a draft.** Every reader of drafts asks for the record of the version it read: unsettled, the words go into the line and the box stays empty; `landed`, the box stays empty and the draft is cleared. The record goes only when that exact version's clear was answered, or another version is kept there.
- If the person types something new, that becomes the stored draft, `draft` turns null, and the words are only in main's memory. The same where nothing stores a draft (a terminal session elsewhere, a link that is down).
- A quit asks first if a record's words are only in memory: no version, or one whose save was not answered. `landed` words need no question. So does a window that holds words which stand apart from another device's draft.

### What each reader shows

| Stands | The line: the words, and | Buttons |
|---|---|---|
| any but `not-sent` and `unknown`, first 300 ms | no line | |
| `ready` | Sending… | Cancel |
| `out`, `landed` | Sending…; Checking whether X got this… while it is asked | |
| `taken` | The terminal (on X) has it, with what holds it | Dismiss |
| `not-sent` | Not sent: X doesn't answer · Not sent: why | Send again, Edit |
| `unknown` | X can't say whether this arrived | Send again, Dismiss |

- *Composer*: nothing of its own. A press that was refused before anything was tried (too long, a card has to be answered first) leaves the words in the box with a notice, without Retry. Everything else is the line's.
- *Queue above the box*: its own "Sending…" row is not drawn while a line of this session stands for that message.
- *Quick reply, comment card, notification reply and the like* hand their words to the line after 300 ms, or show a refusal that came sooner themselves.
- Edit and Cancel put the words into the box, before anything typed since.
- After a quit without a stored draft the words are lost (the person was asked): "A message from 14:05", with Dismiss alone.

### What the design challenge changed

One reviewer tried to break the first version of this page. Taken in above: `plain` attempts and the write before every local send; the reserved draft version and the rule that a version with a record is no draft; `landed` held until the clear is answered; `doubt`; files to a terminal end Cancel; following a moved delivery; no line that goes by the clock while the view is behind.

Not taken: the engine host answers `queued` even when its queue file could not be saved twice in a row. That was so before, pauses the queue and says so in the session; it belongs to the queue. And a queue or transcript row carries no name of the operation that made it, so for as long as an answer is lost a message can stand in the conversation and in a line that says it is being checked. On a new channel the question goes before the subscriptions, so this lasts one round trip; after `unknown` it is what the line says.
