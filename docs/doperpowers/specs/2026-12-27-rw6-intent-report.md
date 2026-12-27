# The intention and its line: report

Delivery 3 of [One intention, one result](2026-12-27-rw6-operations-design.md).

## The record, as designed before building

Main keeps one record for each message a person sends, in `src/main/intents/`. Everything on screen reads it. X is the session's machine.

**Fields.** `id` (made at the press), `kind` (message, stop, answer), `to` (the session's address), `pressedAt`, the conversation it was pressed in (engine session id where the window knew one), `draft` (the `updatedAt` of the stored draft that holds exactly these words, or null), its attempts (`opId`, `opCreated`, executor, ledger name, and for this Mac's terminals the delivery key), and `stands`. Only in memory: the words (the composer's document and its text), and whether the machine is being asked.

**On disk** (`intents.json` in the profile, replaced whole and synced): every record from the moment an attempt may leave, never with words. A record that stands `ready` or `not-sent` is not on disk: nothing of it can act, and after a quit its stored draft is again an ordinary draft.

| Stands | Means | Goes to, and who writes it (always main) |
|---|---|---|
| `ready` | Pressed. No copy can have left. Files go up, the session is started, or the connection is waited for, at most to 5 s after the press | `out`, just before a copy leaves · gone, by Cancel or because the window took the words back into the box (nothing was tried) · `not-sent`: no connection in time, a refusal before anything left, the window reloaded before it handed the message over |
| `out` | On disk first, then a copy may leave. Only asked about from here on | `taken` · `not-sent`: the machine refused it, or its named ledger proves it never came · `unknown`: nobody can say (other ledger, unwritten, past 23 h, refused to say) · `out` with a new attempt, once, by itself: the proof, and still within 5 s of the press (delivery 1's rule) |
| `taken`, by the app's engine host | In that machine's own stored queue, or handed to its engine | gone, when a window draws it from the conversation or the queue, or 10 s later |
| `taken`, by a terminal | The bridge has it; it is not in the conversation yet | gone, when it entered · `not-sent`, when the bridge refuses it · `unknown`, when the session or its state is gone |
| `not-sent` | Nothing ran and nothing will | `ready` by Send again (a new press) · gone, by Edit |
| `unknown` | Final | `ready` by Send again, a second attempt a person asked for after being told · gone, by Dismiss |

**One decider.** All of this is one object in main, and each change is one synchronous step, so of two that exclude each other one is refused and says so:

- *Cancel against going out.* An act waits in the link's table. Before each copy the table awaits the record's write (`out`, with this attempt), then sends in the same step in which it looks whether the act was withdrawn. Cancel withdraws it while no copy has gone, writes that, and answers `won`; otherwise it answers that it lost, and the line says "It had already gone out". A write that fails sends nothing: `not-sent`.
- *Pressed twice.* The words leave the box as the line takes them. A second press on the same stored draft version (another box or window) names that version, and joins the record that stands. Equal words typed again are another version, so two messages.
- *Send again against Edit or Dismiss, or pressed twice.* Main takes the first.

**After a quit** main reads the file. Each `out` is asked about by its last attempt, over the link or from this Mac's ledger, until an answer or the horizon. `taken` by a terminal goes on being asked. `unknown` stands. `taken` by an engine host stands only while its stored draft is to be cleared.

**This Mac's own sessions** take the same path. Their messages go to the engine host as claimed operations (`host.op`), and to the services for terminals (`machine.op`), which is what a message from a phone already does; so this Mac's ledgers can be asked as X's are. The record's write runs beside the send and is not waited for: after a crash in those few milliseconds the draft is an ordinary draft again and the conversation shows the message. Where the ledger can't take it (closed, an older daemon, a session without an engine id yet), nothing ran, and the message goes as before; an answer lost then is `unknown`.

**Conversation.** An attempt goes only if the session's engine id is still the one shown at the press, where both are known (a `/clear` changes it, a restart does not). Otherwise `not-sent`: "the conversation was cleared". The rest waits for delivery 2's statements.

**Stop and answers** to another machine get a record (`out`, then gone at their end), so that after a quit or a reload main goes on asking and the window says the outcome in delivery 1's words. They wait for no connection: with none they are refused at once. On this Mac they get none: the request or the turn itself shows what became of them when the app is back.

### Where the words are

- To 300 ms after the press they stay in the box, which takes no typing, as today. An ordinary send is in the conversation by then: the box empties and no line is ever drawn.
- After that they stand in the line above the composer, and the box is free. The box and the line change in one step. The line goes in the step in which the transcript has the message's row, or the queue above the box lists it.
- The stored draft is not cleared. As the line takes the words, a draft not yet stored is stored, and the record names its version. No mark is written into the draft, so no other device sees a change.
- If the person types something new, that becomes the stored draft, `draft` turns null, and the words are only in main's memory. The same where nothing stores a draft (a terminal session elsewhere, a link that is down).
- The window clears the draft when the message is `taken` by an engine host or has entered, and only if `draft` still names its version. If no box is open, the next one that reads that version takes it for sent and clears it. A box that reads a version whose record is unsettled puts it in the line and stays empty.
- A quit asks first if a record's words are only in memory (any standing but a settled one), or if a window holds words that stand apart from another device's draft.

### What each reader shows

| Stands | The line: the words, and | Buttons |
|---|---|---|
| `ready` or `out`, first 300 ms | no line | |
| `ready` | Sending… | Cancel |
| `out` | Sending…; Checking whether X got this… once it is asked | |
| `taken`, engine host | Sending… | |
| `taken`, terminal | Queued, with what holds it · The terminal (on X) has it | Dismiss |
| `not-sent` | Not sent: X doesn't answer · Not sent: why | Send again, Edit |
| `unknown` | X can't say whether this arrived | Send again, Dismiss |

- *Composer*: nothing of its own. A press that was refused before anything was tried (too long, a card has to be answered first) leaves the words in the box with a notice, without Retry. Everything else is the line's.
- *Queue above the box*: its own "Sending…" row is not drawn while a line of this session stands for that message.
- *Quick reply, comment card, notification reply and the like* hand their words to the line after 300 ms, or show a refusal that came sooner themselves.
- Edit and Cancel put the words into the box, before anything typed since.
- After a quit without a stored draft the words are lost (the person was asked): "A message from 14:05".
