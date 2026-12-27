# What a machine states: report

Delivery 2 of [One intention, one result](2026-12-27-rw6-operations-design.md), contract X4's identity and eligibility half, in two pull requests: sminos 1.150.0 (doperpowers 1035, merged) and this one in MAWS. A person sees nothing new. Nothing is stored for a message or a conversation, no message waits, and no screen changed.

## The contract as built

Four things, on roads that keep no order between them. Main joins them in one place, [`src/main/sessions/stated.ts`](../../../src/main/sessions/stated.ts).

| What | Where it comes from | Shape | Offered by |
|---|---|---|---|
| Where the conversation stands, an app session that runs | Its status, `conversation`, in order with its rows | `{name, mark}` | The field's presence |
| The same, a terminal session | sminos's session plane: `conversation` in a main subscription's snapshot, and as a message at each change | `{name, mark}` | sminos sends it where the endpoint's RL10 welcome lists `conversation` |
| The same, an app session nothing runs | Its `checkout` feed, `session.stated`, `conversation` | `{name, mark}` | `rl2.stated`, listed by both sides (RL2 minor 26) |
| Whose the session is | The same event, `standing` | `{yours, mark}`, or null: can't be told now | `rl2.stated` |
| The launch | The status or the terminal's presence, as before | | |
| The ledger | Delivery 1's `ledgers`: the engine host's for an app session, sminos's for a terminal | | `rl2.ledger-names` |

- **`name`** null, or no statement at all: nothing can be said. **`mark`** null: something runs, or waits to enter. `empty`: nothing has reached the conversation yet. All of them are compared and never read.
- **When stated.** The standing and the feed's conversation as the feed opens, and again when something they rest on changes: the session's record, sminos's link, the org's state, the grant of the feed. The app session's as part of its status. A terminal's at each change of the point.
- **The machine's own reading** for an app session is the internal command `session.point` (wire minor 111), owned by the machine's services, which no other machine can call.
- **Older on either side:** the field, message or event is absent, and main answers "not stated". Nothing else changes for them.

### What main answers

`of(machine, session)` gives the conversation, launch, ledger and standing that stand now, each null when not stated; `onChange` tells of each change; `at(machine, session, given)` gives the point a particular view stands at. It is keyed by machine and session, so a session that moved to another machine has nothing there of what the machine it left had said.

A stream's word counts while its view is `current`. Without such a stream the feed's counts. A lost channel, a feed that ended or opened again, a field that doesn't read and an older machine all give null at once. The last statement is not kept: who needs it keeps it.

## The name and the mark

**The name is new** after `/clear`, a rewind, a fork, a move to another session and a transcript that was replaced or written over. In an app session each of these but `/clear` and a fork also leaves no mark until a row follows: the last row is on the branch left too, so a view that shows it may not have seen the change. Compaction appends to the same transcript: the name stays and the mark moves.

**A new process.**

- App session: the engine host keeps a small file beside the session's state. It is marked open before the status says that anything runs or waits, and closed once the transcript holds everything this host saw. A launch that finds it closed keeps the name; one that finds it open, or can't read it, gives a new one. An engine host that takes over a running engine goes on with it, and waits for the last message its journal holds. The daemon restarting changes nothing.
- Terminal session: a new process always means a new name. sminos can't show that the one before lost nothing.

**The mark is the last row that reached the conversation**, whoever wrote it: a person here, another device, another session, an agent, a scheduled task, a command typed in the terminal. Not counted are the engine's own notes of a turn (durations, retries), the context it repeats to the model, and rows of a SessionStart hook at a wake. A kind of row the list doesn't know counts, so a new one costs a question and hides nothing. While a mark is said of an app session at rest, its transcript is watched, so what a terminal or another program adds is seen within about a second.

**While something waits there is no mark:**

| | Seen | Not seen |
|---|---|---|
| App session | The host's queue, a steer or a bash command under way, a Stop in progress, a request waiting for an answer, a peer message held back, a turn that lost output | What is still on its way to the host |
| Terminal session | The bridge's queue, a delivery under way, the engine's own queue, messages handed to the inbox and not yet logged | On a machine that watches no arrivals, a message in the inbox and not yet logged; the milliseconds around a turn's start |

Whoever chooses to wait while X works hasn't seen how that turn ends, so asking later is what the spec wants. Neither 3 nor 4 needs a mark mid-turn.

The feed gives an app session's point only while no process has the session. One that runs has its stream's word or none.

After a host died in the middle of a turn, the services say nothing of the session until it is launched again, and then the name is new.

## The standing

True only where the person is the only owner of the machine and of the session, by an enrollment that names them, the session is listed and shared with nobody. An administrator of an org-owned machine is not its owner.

Its mark is made of the session, its owners, sminos's count of access, share and owner changes (`policyRev`), and a word the endpoint keeps for the person's and the machine's enrollments. That word is given anew whenever any state of the org since the last look differs for either of them, including the states of a time the endpoint didn't run, and when those states are no longer all held.

| Way it changes | Tested |
|---|---|
| Another owner of the session; private; a share | Each is a "no"; there and back moves the mark, at a running endpoint ([feeds](../../../test/endpoint/feeds.test.ts)) and while this Mac was away, over a real link ([remote](../../../test/lane-a/remote.test.ts)) |
| The machine shared with another owner, or given to the org | A "no"; there and back moves the mark, with the endpoint running and across its restart ([standing](../../../test/endpoint/standing.test.ts)) |
| A device of the person's enrolled and revoked | Moves the mark, there and back |
| Another person's enrollment, a restart with nothing changed | The mark stays |
| sminos's link not whole, no record, an sminos that counts no changes | Not told |

**`standing: null` is not "no".** It means that the machine can't tell now, for instance while sminos restarts. What was kept is deleted on a stated `yours: false` or another mark. On null nothing new is kept.

Two sides that a person could trip over: enrolling another device of one's own changes the mark too, since the whole entry is compared; and a grant of rights on the machine, a shell for one, is not part of the standing.

## For delivery 3

- Nothing in it needs a mark. The name and launch at the press are there as `of(...)`.

## For delivery 4

- **The comparison and the hand-over must be one step at the machine.** What main holds is what this Mac saw, never the check. The engine host is where the step belongs: read the transcript once more, then compare name and mark, find the session at rest and hand over, without waiting for anything in between. The point it holds in memory can be a second behind what another program wrote, and a terminal that has the same session open may hold a message nobody here sees.
- **Ask main for the point with `at`, not `of`.** A statement can arrive before the rows it speaks of: the feed and the stream have no order between them, and a status can overtake the rows it follows. `at` answers only where the view was *given* the row the mark names, whichever came first. The caller says which rows that is. Count every row delivered, drawn or not: over 300 of this Mac's conversations, the last row at rest in a terminal session was a local command's record four times in ten, and it draws little or nothing.
- **The other order costs a question.** A row that was drawn before its statement came leaves the older point standing for a moment. A message bound to it is found passed by at the machine, and asks.
- **An app session that nothing runs** has its point from the feed. After a wake the engine host's first status says the same name and mark, if nothing was added.
- **Terminal sessions ask, as the spec says.** The spec's open question, whether the bridge can see a hand-off to another session in time: it can within about a second, not at the instant of a submit. The engine records ← and `/background` 0.34 to 0.62 s after the key; `/clear` and a fork are seen by the changed session at once. So "a conversation that may have moved counts as moved" stays right.
- After a rewind with nothing sent since, an app session has no mark, so the message asks. sminos does state one for a terminal session then, under the new name: `at` can answer it to a view that hasn't seen the rewind yet. Terminals ask anyway.
- A Stop doesn't move the mark by itself. The row the engine writes for an interrupted turn does.

## For RW5's saved copies

- They read `standing` alone, by `of` and `onChange`. Compare its mark with the one held when the copy was made.
- A session's feed is open only while a tab holds the session. A standing that changed in between is seen at the next opening, by its mark; until then nothing is known of it.
- This Mac's own sessions are not in this place: nothing states them, and they are not another machine's.

## Unverified, and limits

- No case drives a real engine: the transcript rules rest on 300 conversations of this Mac (aggregates only) and on the pinned engine's records.
- An org's certificate for a machine that lapsed and was renewed while nobody looked isn't counted as a change, since the states of the org don't show it.
- A rewind is seen by the record that the pinned engine writes for it. An older engine in a terminal can go back in an app session's conversation without one: the mark moves with its first row, so a message that waited asks, but the name stays.
- Where a host can write neither the point's file nor its directory while a session goes to work, the last proof stays on disk, and a crash in that very turn is not seen.
- A transcript written over in place is noticed by the 4 KB before the last read. A change further back, with those bytes as they were, isn't.
- After lost output in a turn the app session's mark stays unsaid until the next turn.

## Checks

- Static, unit, `e2e:remote` and `e2e:machines` green on `e722b2b965` ([run](https://github.com/SSFSKIM/MAWS/actions/runs/52136179614)). sminos's gates were green on its last commit before main merged it.
- Reviews at `high`: sminos in three rounds, MAWS in three (12 findings, then 10, then 2 on the last fixes). All fixed but two, which are the second and third limits above.
- On this Mac, two timer cases of `src/main/lane-b/remote-session.test.ts` failed under a load of 430 and passed in the hosted runs, before and after.
