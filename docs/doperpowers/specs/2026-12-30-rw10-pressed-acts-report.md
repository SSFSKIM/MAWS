# A press acts on what was shown: report

G2 of [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), as built. It extends contract X5 of [One intention, one result](2026-12-27-rw6-operations-design.md): a Stop and an answer already named what they were pressed on; now every act on a session does. "X" is the session's machine, "here" the person's Mac.

## The rule

1. **Only a real Send wakes a session**, from any state but one: a person stopped it. Then the message stays here and its line asks "Resume & send".
2. **A setting or a command that this Mac too would start the engine for** may wake a session on X only when it was pressed on that conversation shown at rest, and never one a person stopped. These are model, effort, thinking, permission mode, `/btw`, rewind, MCP on and off and reconnect, and Reload plugins (`WAKES_AT_REST`).
3. **Everything else belongs to a launch.** It starts nothing, and reaches no later launch and no other conversation in the same process (`/clear`). Compact and a message relayed to an agent travel as a send does and belong here too: nobody wrote them to the conversation.
4. **Five seconds.** A press that couldn't reach X in that time starts nothing later, one that waited behind another message included: "the session isn't running on X. Send it again to start it". A session that runs still takes it.
5. **A rewind also names the point it was pressed on.** If the conversation went on since, or the window doesn't show its end, it is refused and starts nothing. An edit of a message, which starts the session to rewind there, is held to the same.

The lists are in [`src/shared/sessions/waking.ts`](../../../src/shared/sessions/waking.ts), with every code; the words of a code are X11's, in [`src/shared/sessions/fate.ts`](../../../src/shared/sessions/fate.ts).

## How a press says what it was made on

The window adds `shown {launch, conversation, rows?}` beside the machine a command goes to, read in the press itself, before anything is waited for ([`src/renderer/src/sessions/pressed-on.ts`](../../../src/renderer/src/sessions/pressed-on.ts)). It never leaves this Mac. Main holds the act to it, seals it with that launch as before, and the engine host or sminos compares the launch again as it claims the act, and refuses one whose process has ended though its row is still there. A new act on a session belongs in one of the two lists; one in neither carries no `shown` and is refused for a session on another machine.

## A Send that wakes: one operation

`session.send.waking {appSessionId, conversation, content, uploads?, resume?, steer?}`, offered under `rl2.pressed-wakes`.

- **X's endpoint** checks the right to converse, asks X's services to wake the session, checks the right again, and hands the words to the engine host, whose ledger claims them, all under the one id. While the start runs, a question about the id is answered "in progress".
- **Nothing is claimed before the session runs.** So whatever dies in between, X's ledger proves that the words never came, and a copy still on its way is refused. The words are in no file on X until the engine host has them.
- **The answer** is what `session.send` answers, or `{step: 'undelivered', why, said?}` in X11's words. `why`: `stopped`, `moved` (another conversation is there now), `archived`, `elsewhere` (a terminal or a job has it), `cwd`, `trust`, `relay`, `start-failed` (with the machine's sentence), `busy`, `older`, `no-wake`.
- **"Resume & send"** is the same message pressed again with `resume`. It travels on the message's record (`intent.send`), so a crash between the press and the start is found again like any other.

The tab and Peers read one answer. A terminal session's answer is `no-wake` ("the session was started in a terminal, and can't be started from here; start it on X") until G8 gives sminos the same operation.

## Every act, before and now

*Pin* is what X compares. *Before the press*, *on the way* and *at X* say when the launch it was made on ended. Now, all three are refused with nothing done unless the row says otherwise.

### A session MAWS runs

| Act | Pin before | What a gone launch did before | Pin now | Now |
|---|---|---|---|---|
| Send, steer (a steer keeps "now" or "next") | launch, set after a start | Started the session, a stopped one too, then sent | the conversation | Wakes, but a stopped one asks. A launch that ended on the way: goes to the conversation, once |
| Stop | launch and turn (RW6) | Refused | the same | the same |
| Answer to a permission, question or plan | launch and request (RW6), read again first | Refused | launch and the request's own event, in one exchange | the same |
| Answer to a MAWS ask | launch, set after a start | **Started the session**, then "not pending" | launch | Refused |
| Answer to a pane | live launch | Refused; pressed on the launch before, **reached the later one** | launch | Refused |
| Compact, a relay to an agent | as a Send | **Started the session** to do it | launch | Refused. The box under a transcript row that writes to an agent starts the session first where it is shown at rest, as Load now does |
| Stop a task | launch, set after a start | **Started the session**; the later launch was asked to stop a task of that name | launch, and the engine host knows the task | Refused |
| Queue: edit, promote, pause, hold, remove | launch, set after a start | **Started the session**, and changed the later launch's queue | launch | Refused |
| Send now, take back | live launch | Refused; pressed before, reached the later one, which had no such message | launch | Refused |
| Clear a side question; close a session (`forget`); keep; make a title | launch, set after a start | **Started the session** to do it | launch | Refused |
| Model, effort, thinking, mode, `/btw`, MCP, Reload plugins | launch, set after a start | **Started the session**, a stopped one too; set on a later launch | launch, or the conversation shown at rest | Wakes only at rest as shown |
| Rewind | as above, and the engine's own check of the last message | Started the session, a stopped one too | the same, and the point | Refused where it went on, before anything starts |
| Restore files | as above, with no check | Started the session; **restored over newer work** | the same, and the point (`point`), checked by the engine host | Refused where it went on, and by this app where X can't check it ("update MAWS on X"). The dry run never starts one |
| Load now, a chip's start | nothing | **Started the session**, a stopped one too | the conversation (`pressed`) | Starts only that conversation, never one stopped; shown running, it joins that launch and starts none |

### A terminal session

| Act | Pin before | Now |
|---|---|---|
| Send | launch, at X's endpoint and again at the bridge | the same. Not running: refused `no-wake`, the words stay here |
| Stop | launch and turn; **an sminos older than `interrupt.turn` stopped whichever turn ran** | Refused there: "update sminos on X to stop a turn from here", on the control before the press |
| Answer, decision | launch and the request's digest | the same |
| Model, command, `/btw`, compact, stop an agent, tell an agent | the launch of the moment it left here, **not the one shown** | the launch shown. A command typed as a message is the conversation's, as a Send |
| `/background` between press and arrival | The successor is another session with another launch, so nothing reached it; the person read "you can read this session but not act on it" | Nothing reaches it, and the words are "the session has ended or moved on X" |

That last row is what [#943](https://github.com/SSFSKIM/MAWS/issues/943) asks under "an act sealed before the move never reaches the successor"; keeping the row and the pane across the move is still that issue's. [#706](https://github.com/SSFSKIM/MAWS/issues/706), how a steer is drawn before it is read, is unchanged.

### Acts of the machine, which belong to no launch

Archive, unarchive, rename, dismiss, acknowledge, fork, a session's draft, delivery, the question sheet's answers, terminals, forwards, git and files name the record, the sheet's revision, the terminal or the file they were made on. None of them starts a session's engine but a fork, which starts its own. Unchanged.

## What starts a session on X, asked there

[`src/services/sessions/waking.ts`](../../../src/services/sessions/waking.ts), under the lock every start takes and with nothing running:

- **stopped**: the point file says a person stopped it (`left: 'stopped'`), or can't be read, as it is where a Stop couldn't be written. The stop MAWS makes of an idle session so another program can write it (`ifIdle`) was marked the same; it no longer is. A session put away that way by MAWS from before this asks once; the words sent then clear the mark.
- **moved**: another conversation is there; or, where the press named a point, the conversation went on.
- A person who starts a stopped session again and says nothing in it leaves it "stopped", as RW6 has it for messages that wait. A Send from another Mac then asks once more.

## Older on either side

| | What happens |
|---|---|
| **An older app, this X** | Its start says nothing of what was pressed. X starts the session only after MAWS's own release of it (idle or memory), else refuses: "Update MAWS on this Mac to start this session from here". The words stay in that app's line. One case is left open: a stale answer to a session MAWS released still starts it. It reaches nothing there: the engine host refuses an ask or a task that isn't that launch's |
| **This app, an older X** | A setting, a rewind or Load now pressed at rest is refused: "update MAWS on X and try again". **A Send goes as it did,** a start and then the words, so there it still starts a session that a person stopped. That X marks its own releases as stopped too, so this app couldn't tell them apart. It ends with X's update |
| | An answer: this app names the event, and where X wants the digest it reads the request and answers again, as before |
| **An older app, restoring files** | It can't say where the conversation stood, so X restores nothing: "Update MAWS on this Mac to restore this session's files from here". Its dry run answers as before |
| **An older engine host under this endpoint** | The answer goes again with its digest; the rest as an older X |
| **An older sminos** | No Stop, with why. Everything else as before |

## An answer in one exchange

RW6 read the request again before each answer, to give X its digest. The event's own id names the request exactly: X compares it with the event its broker holds, and the engine's changed or repeated request under one id is refused by it alone ([`src/engine-host/ops-bound-answer.test.ts`](../../../src/engine-host/ops-bound-answer.test.ts), each case with and without the digest).

In milliseconds from the press to the other machine, three rounds of each build in turn on one hosted Mac, over the relay ([run 52684875552](https://github.com/SSFSKIM/MAWS/actions/runs/52684875552)); that step holds replies back by 400 ms, to lose one on its way:

| | Master | This |
|---|---|---|
| An answer, a session MAWS runs | 569, 597, 717 | 104, 122, 190 |
| An answer, a terminal session | 151, 169, 204 | 115, 134, 215 |
| Stop, a terminal's button changes | 49, 54, 56 | 45, 52, 54 |
| Stop, an app session's button changes | 52, 59, 175 | 70, 74, 168 |

## Limits

- **The five seconds are kept here, not at X.** An act that left in time and crawled over a slow link still starts the session when it lands; the message reads as on its way until then. X can't tell a late one from a Mac whose clock is behind.
- **An older X, or an older engine host, keeps a row that ended under the same launch.** A queue edit or a Keep that crosses with that end changes the saved queue, where a newer one refuses. It is the queue the person saw; it ends with the update.
- A refusal `undelivered` that is itself lost on the way back is told later as "X never got it", not with its reason. Nothing was done either way.
- A start that failed can leave the session marked as stopped, since the clean-up ends its process as a Stop does; the next Send asks once.
- A message that waited behind another past the five seconds isn't sent to a session at rest: the person presses again.
- What a terminal session needs to be woken from here is G8's.
