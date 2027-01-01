# The intention and its line: report

Delivery 3 of [One intention, one result](2026-12-27-rw6-operations-design.md), in two pull requests: sminos 1.149.0 (doperpowers 1033, merged) and this one in MAWS.

What a person has now: after Send, the words stand in one place under the conversation until they are in it, and that place says what is known of them. The app goes on asking after a quit and a page reload. The 60 s silent wait, the pending strip's Send again and the composer's Retry are gone. An ordinary send shows no line at all.

## The record

Main keeps one record for each message a person sends, in `src/main/intents/`. Everything on screen reads it. X is the session's machine. Three things are kept apart in it: what became of the press (`stands`), which stored draft its words are (`draft`), and whether a line is drawn, which is a window's own matter and proves nothing.

**Fields.** `id` (made at the press), `press` (1, and one more with each Send again), `kind` (message, stop, answer), `to` (the session's address), `pressedAt`, the conversation it was pressed in (engine session id where the window knew one; beside it, for delivery 4, the name its machine stated for it, where it stated one), `draft` (the version that holds exactly these words, reserved at the press, or null), `doubt` (an earlier attempt of these words may have arrived), `hidden` (dismissed, below), `after` (asked to go after the running turn, not into it), `less` (its files are in the session already, so what is left to send is the text, whatever the stored draft still holds), for an answer the request and which raise of it was on screen, its last attempt (operation id and time, command, executor, ledger name; for this Mac's terminals the delivery key; or `plain`: one no ledger can answer for, though a terminal may still name its end by that key), and `stands`. Only in memory: the words, and whether the machine is being asked.

**On disk** (`intents/intents.json` in the profile, replaced whole): never the words. Written before anything of the message leaves main. For another machine it is synced to the disk first, and so is every later write while such a message is out; for this Mac's sessions it is written and not synced, which takes about a millisecond and outlives a crash of the app (after a power loss the ledger on this Mac may have lost as much).

| Stands | Means | Goes to, and who writes it (always main) |
|---|---|---|
| `ready` | Pressed. Nothing of it can have left. Files go up to another machine, the session is started, or the connection that dropped is waited for, at most to 5 s after the press. Not on disk | `out`, before anything leaves · gone, by Cancel or because the window took the words back (nothing was tried) · `not-sent`: no connection (at once, if the link was already said to be down at the press; else 5 s after it), a refusal before anything left, the window went away before it handed the message over |
| `out` | A copy may leave, or may have left. Only asked about from here on | `landed` · `taken` · `not-sent`: the machine refused it, or its named ledger proves it never came · `unknown`: nobody can say (other ledger, unwritten, past 23 h, refused to say, a `plain` attempt whose answer was lost) · `out` with a new attempt, by itself: the proof, and still within 5 s of the press (delivery 1's rule) |
| `taken` | A terminal's bridge has it; it is not in the conversation yet | `landed`, when it entered · `not-sent`, when the bridge refuses it (`moved` with a successor key follows that key instead) · `unknown`, when nothing is left that would know · hidden, by Dismiss |
| `landed` | In the machine's own queue, or handed to its engine, or entered | gone, once its draft is cleared and a window has it in the conversation or the queue |
| `not-sent` | Nothing ran and nothing will. Not on disk | `ready` by Send again (a new press) · gone, by Edit |
| `unknown` | Nobody can say now. Final, but for a terminal of this Mac that may have it: its stream can still name the end, in a later run of the app too | `landed`, `taken` or `not-sent` by that word · `ready` with `doubt` by Send again, which a person asks for after being told · gone, or hidden, by Dismiss |

A record with `doubt` stays on disk as `unknown` until its new attempt goes out, and goes back to `unknown` if that one is cancelled or not sent: what is not known of the first does not become "not sent" because the second did not go.

**Dismiss** takes the line away at once. The record goes with it, unless its terminal has yet to say what became of the message, or a stored draft still holds the words: then it stays, `hidden`, on disk too, so that draft is neither shown nor sent as if it were new until it is known to be cleared. A terminal is listened to in this way whether the line said that it has the message or that nobody can say.

**A press is handed over once.** Each press has its number, which the window that made it was given with it. Main takes files, the message and the window's own end of it only from that window, under that number, and the message once. A run of the window that comes late with an earlier press sends nothing.

**One decider.** All of this is one object in main, and each change is one synchronous step, so of two that exclude each other one is refused and says so:

- *Cancel against going out.* An act waits in the link's table. Before each copy the table awaits the record's write (`out`, with this attempt), then looks again, in the step in which it sends: whether the act was withdrawn, whether its time ran out, whether the conversation is still the one of the press, which channel is current. The copy that goes again by itself has until 5 s after the press, its write included. One write is out at a time, so a channel that changes meanwhile sends one copy. Cancel withdraws the act while no copy has gone, and answers `won`; otherwise it answers that it lost, and the line says "It had already gone out". A write that fails sends nothing: `not-sent`.
- *A message that waits its turn* behind another one is withdrawn the same way, by Cancel or at the end of the grace, and is passed over when its turn comes.
- *Files to a terminal of this Mac* go into the session by themselves, before the text. The first of them makes the record `out` (`plain`), so Cancel loses from there. If the text then fails, what is left to send is what the line offers; the stored draft is not written again for it.
- *Pressed twice.* The words leave the box as the line takes them. A second press on the same draft version (another box or window) joins the record that stands. Equal words typed again are another version, so two messages.
- *Send again against Edit or Dismiss, or pressed twice.* Main takes the first. Each of them, and Cancel, names the press its line showed, so a line that is a moment old in another window can't act on a newer press.

**After a quit** main reads the file. Each `out` is asked about by its last attempt, over the link or from this Mac's ledger, until an answer or the horizon; a `plain` one is `unknown`. A link that closed (a quit, a sign-out) proves nothing, so its messages stay `out` and are asked about on the next link. `taken` goes on being asked: sminos answers a later query of such a send with what the session said since (its `sends-entered`), and this Mac's services keep the fate of a delivery for a day. `unknown` stands. `landed` stands until its draft is cleared.

**This Mac's own sessions** take the same path. Their messages go to the engine host as claimed operations (`host.op`), and to the services for terminals (`machine.op`), which is what a message from a phone already does; so this Mac's ledgers can be asked as X's are. Where that can't be (a session without an engine id yet, an older daemon) the attempt is written as `plain` and goes as before. A claimed attempt that was refused before it ran (the ledger closed) becomes a `plain` one, written first; one that timed out or lost its host never does. One refused because the session's process had just been replaced is claimed again on what the session says then, for about 5 s, and is `not-sent` after that ("the session was restarting"): it never goes unclaimed, for nothing would hold it to its conversation.

**The grace** is for a view that was current until the press. After a loss the link still reads up for 2 s, so a press just as the connection drops is held, to 5 s after itself, with Cancel. One pressed under "Reconnecting to X…" comes back at once, `not-sent`: what the person saw may be old. What counts is the channel, not the link's word: one that is lost again at 4.9 s sends nothing at 5.5 s. Files that are still going up are the exception, since their own operations outlast a short loss.

**Conversation.** An attempt goes only if the session's engine id is still the one shown at the press, where both are known (a `/clear` changes it, a restart does not). Otherwise `not-sent`: "the conversation was cleared". It is asked again before each copy, since a message can wait for its channel or for its record to be written. Send again names the conversation of its own press. For a terminal of this Mac main may hear of a `/clear` too late, so the terminals' driver is told the conversation with the text, the command and the files, and takes them into that one, or into one that provably continues it, alone.

**Stop and answers** to another machine get a record (`out`, then gone at their end), so that after a quit or a reload main goes on asking and the window says the outcome in delivery 1's words. They wait for no connection: with none they are refused at once, and one whose connection goes before it left is refused too, not carried to the next one. That holds from the press, so also while the app is still reading the request or the turn it belongs to. On this Mac they get none: the request or the turn itself shows what became of them when the app is back.

### Where the words are

- To 300 ms after the press they stay in the box. An ordinary send is in the conversation by then: the box empties and no line is ever drawn. So on a healthy link nothing flashes: a line appears 300 ms after the press at the earliest, for a message the conversation doesn't show by then. For a session on another machine the box itself shows the press at once: its words are muted and Send is dimmed until the message lands, its line stands, or the words come back (RW8). There the person may type on meanwhile: a likeness of the words stands over a box that is empty already, so a composition goes on undisturbed, and what was typed is in the box as soon as the words are gone, or after them when they come back. A second Send waits for the first, as before. On this Mac's own sessions, where the answer takes no round trip, the box takes no typing until it comes.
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
- Long words are cut to two lines, their line breaks read as spaces; a click on them, or Enter on the line, opens the whole, before a Dismiss too.
- Edit and Cancel put the words into the box, before anything typed since.
- After a quit without a stored draft the words are lost (the person was asked): "A message from 14:05", with Dismiss alone.

### Every word a person sees

In [`src/shared/intent/words.ts`](../../../src/shared/intent/words.ts), but for the last rows. X is the machine's name.

| Where | Words |
|---|---|
| The line, on its way | Sending… · Checking whether X got this… · Checking whether this arrived… (this Mac) |
| The line, in a terminal | The terminal has it · The terminal on X has it · Close the panel open in the terminal (Esc) to send it. · Waiting for the terminal. A panel open there holds it; Esc closes it. |
| The line, not sent | Not sent: X doesn't answer · Not sent: X never got it · Not sent: the session's host doesn't answer · Not sent: the conversation was cleared · Not sent: this Mac couldn't save it before sending · Not sent: the window closed first · Not sent: the session was restarting · Not sent: and the refusing side's own reason |
| The line, not known | X can't say whether this arrived · MAWS can't say whether this arrived |
| The line, else | It had already gone out (a Cancel that lost) · A message from Oct 6, 2:05 PM (its words are lost) |
| Its buttons | Cancel · Send again · Edit · Dismiss |
| Stop and answers, new or changed | Not stopped: X is offline · Not answered: X is offline · Not answered: X never got it · after a quit: Not answered: X was no longer waiting for it · Not answered: the session on X couldn't take it |
| After a quit, on the request's card | Couldn't deliver the answer, with the reason · Couldn't confirm the answer · it may have been applied (a terminal's, which can be answered again) |
| Files whose arrival is not known | The images or PDFs may have reached the session: check the transcript before sending them again |
| The quit question | Quitting now loses words you wrote · 1 message isn't in its conversation yet, and the words are saved nowhere else. · 1 draft was also changed on another device, and what you typed here is saved nowhere else. · Quit anyway, Cancel |
| Quick reply | Sent |
| A notification's reply that did not go | nothing of its own any more: the app opens the session, whose line says it |
| A comment sent to another session | Not sent to (title) · Not confirmed yet in (title) · The terminal of (title) has it · Can't say whether this arrived in (title) |
| A session moving away (a preview) | the session is on its way to another machine, or there already; nothing was given to it here · the session has moved; nothing was given to it here |

## What each cut does (acceptance 1 to 3, 5, 9)

Driven at the seam where main meets the machine: the book, the adapter and the link's own table of acts are the real ones; the channel and the machine are played ([`cuts.test.ts`](../../../src/main/intents/cuts.test.ts)). This Mac's own sessions are in [`book.test.ts`](../../../src/main/intents/book.test.ts). In no case does a message run twice.

| Cut | What the person is told |
|---|---|
| The connection goes just before the press, back in 4 s | Sending…, then it is in the conversation |
| The same, back after 5 s | Not sent: X doesn't answer. Nothing goes later |
| Pressed once the link was said to be down | Not sent: X doesn't answer, at once |
| The channel changes while the record is being written | One copy goes, on the new channel |
| The copy is lost on its way, back within 5 s of the press | It goes once more by itself, since the machine's ledger proves that the first never came |
| The same, back later | Checking…, then Not sent: X never got it |
| It ran and the answer was lost | Checking…, for as long as X is away, then it is in the conversation |
| The app quits in any of these after a copy left | The next run asks and says the same |
| The app quits while it waits for the connection | Asked at the quit if the words are stored nowhere; nothing goes |
| X's ledger was lost and begun anew | X can't say whether this arrived |
| X ran it and could not write the result down | X can't say whether this arrived |
| X is still at it when the link is back | Checking…, until it says |
| X never comes back | After 23 h: X can't say whether this arrived |
| The page reloads while it waits | Main sends it; the new page shows the line |
| The record can't be written | Not sent: this Mac couldn't save it before sending |
| The conversation is cleared while the message waits or is being written down | Not sent: the conversation was cleared |
| A second hand-over of one press, or an earlier press come late | Nothing of it goes |
| Cancel while it waits, while its record is written, or behind another message | Taken back. Nothing goes, and nothing is left on disk |
| Cancel once a copy left | It had already gone out |
| Two windows press the same stored draft | One message |
| The same words written again and sent | Two |
| This Mac: the host is lost with the message | Its ledger says; a ledger begun since proves nothing |
| This Mac's terminal: the session moves to another engine id | The line follows it there |
| This Mac's terminal: the post was never answered | MAWS can't say…, until the terminal's own word on it comes, after a quit as well |
| A Stop or an answer whose connection goes before it left | Not stopped, Not answered: X is offline |

## What delivery 4 needs to know

- **The encrypted words** belong beside the record in `src/main/intents/store.ts`, whose file holds none today. `Rec.text` and `doc` are the words in memory, `stored` says whether a stored draft holds them; a third holder makes `lost()` (the quit question) and `lineButtons` (what a record without words offers) right by themselves.
- **"Send when X is back"** is a stand of its own, between `not-sent` and `ready`: kept on disk, and turned into a new press by the machine's answer. `lineButtons` and `lineWords` take it. `not-sent` with code `offline` is where the button stands.
- **The point.** `named` keeps the conversation's name at the press. The mark must come from what the view was given (`at`, delivery 2's report), which only the window knows: `intent.begin` is where it is told.
- **An act that waits is re-examined in the step in which it goes**: `Attempt.open()`, asked before each copy. The comparison of the point there is only this Mac's view of it; the check belongs to the machine.
- `BookDeps.way` is the one place that knows machines. The book knows no address.
- A message pressed while its view is behind (the link is back, the view still catching up) goes today. Whether it should ask is delivery 4's.

## Limits

- Send again goes to the session on the machine of the press. After a move to another machine it is refused again, and says so.
- A line shows once its session is opened. After a quit nothing outside the session says that one of its messages is not known.
- The wait of 60 s stays for what is not a message: a chip for the model or the mode, an edit of the queue, a file saved. (Gone since 1 January 2027: nothing pressed goes by itself after 5 s, [one operation](../../protocol/one-operation.md#time).)
- A terminal session whose bridge is older than sminos 1.149.0 can keep "The terminal has it" until Dismiss.

### What the review changed

The panel read the finished branch and found 52 things, most of them from four causes. Each cause is settled in one place:

1. *A press could be handed over twice, or by a late run of an earlier one.* The press has its number and its holder, and main takes it once.
2. *A window spoke of "the draft" where it meant one version of it.* What it says of a draft now names the version, and main ignores what is said of another.
3. *What held at the press was checked when the message was made, not when it left.* The time, the conversation and a Cancel are asked in the step in which a copy goes, on this Mac's path as well; and what main can't know in time, the terminals' driver checks.
4. *"Nobody can say" ended all interest.* A terminal's later word on such a message is heard, and Dismiss hides instead of forgetting what a stored draft still depends on.

Beside these: how a lost answer is read (a socket that closed after the request was posted, an answer the session could not take, a Stop refused as its turn ended), one count for all sends to this Mac's terminals, so that the end of one can't be read as another's, and a notification's reply, which had an address its session's window did not look for.

A second, narrower reading of those four and of the lost answer found nothing wrong in the record's states, and changed six smaller things: the remainder of a message whose files went in is no longer stored as a draft of its own (it could overwrite newer typing); Stop and answers are held to their connection from the press; Cancel and the other buttons name their press; a dismissed message is still listened to; a message refused for its conversation can't fall back to the way that doesn't check it; and an answer's outcome found after a quit is written on its card once. One point is left as recorded debt: a stored draft that another device replaced since the app last looked still counts as kept at a quit.

### What the design challenge changed

One reviewer tried to break the first version of this page. Taken in above: `plain` attempts and the write before every local send; the reserved draft version and the rule that a version with a record is no draft; `landed` held until the clear is answered; `doubt`; files to a terminal end Cancel; following a moved delivery; no line that goes by the clock while the view is behind.

Not taken: the engine host answers `queued` even when its queue file could not be saved twice in a row. That was so before, pauses the queue and says so in the session; it belongs to the queue. And a queue or transcript row carries no name of the operation that made it, so for as long as an answer is lost a message can stand in the conversation and in a line that says it is being checked. On a new channel the question goes before the subscriptions, so this lasts one round trip; after `unknown` it is what the line says.
