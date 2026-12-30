# Whose session it is

Contract X8: `rl2.whose-session`, IPC 124, RL2 1.33. For whoever sends another machine's member something about a session: a request, a summary, a hit, a result, a draft. Why it is so: [RW10's design](../doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md), "X8". The code: [`src/endpoint/whose-session.ts`](../../src/endpoint/whose-session.ts).

## Three ids

| | What it is | Who gives it |
|---|---|---|
| the **engine session** | one conversation of the engine, as sminos keys its record of it: who owns it, who may see it, which process has it | the engine |
| the **app session** (`appId`) | MAWS's own id of a session, which goes on when its engine session changes. The index gives one to every session it finds, a terminal's too | the machine's index |
| the **address** | what the machine's listing calls the session: a terminal's engine session, or the app session of one MAWS runs | the roster, and every answer here |

The index doesn't know who runs a session, and its record is not proof of who may see it. sminos holds one record per engine session, a terminal's (lane A) or MAWS's (lane B). So:

> A record is a **terminal session** where sminos holds a terminal's record of the engine session it names. Otherwise it is the session MAWS runs.

## The right is judged on what is sent

A record can already name the next engine session while what hangs on it is still the last one's: after a `/clear`, and while a session moves to the background. The title and the text the index holds stay the old conversation's until the new one has written something (`describes`, below). So the question is never "may they see this row?" but "whose words are these?"

| What is sent | It is of | So it goes to who holds the grade on |
|---|---|---|
| a request of a terminal (permission, question, plan) | its engine session **and the launch that raised it** | the terminal session, while sminos names that same launch |
| a request of a process MAWS runs | its engine session, run by MAWS | the app session, and that engine session where the record names another and sminos has a record of it |
| words of a conversation: a snippet, a title it gave, a turn's failure, a message to read | its engine session, whoever runs it now | the session of that id: the terminal's if one has it, else as the line above |

What can't be shown to be the reader's right now is left out: the process is gone, a terminal's record was dropped, the launch is another one or nobody named it, nobody can say which conversation it is of (a terminal's alone; of a session MAWS runs, that goes by the app session). It is left out **without a word**: the answer is the same as if there were nothing, and a member who may only list the session gets no frame, no count and no reason.

### When sminos has dropped the earlier one

The endpoint knows sminos's live list, and a session that has left it isn't one that nobody owned: sminos's own file may still name somebody. So before anything of such a session is sent, sminos is asked for that one (`ownership?`, from sminos 1.159.0: [`rl10/ownership.ts`](../../src/endpoint/rl10/ownership.ts), [`earlier.ts`](../../src/endpoint/earlier.ts)), and the reader needs both `P` and, by `mayReadEnded`, what it was:

- A final record that names members: one of them, by their own id. Naming somebody else always wins, also over the machine's owner.
- A final record that names nobody but the machine, or none at all: the machine must be the reader's alone (`theirsAlone`), and nothing else sminos holds may name somebody else.
- A record without evidence, a session that runs or is a member somewhere, no answer in time: no. "Can't tell" is no, and is asked again in a while.

This holds for a device that asks for terminal sessions and for one that doesn't, for a feed, a search, `attention.list`, and what a record says of the conversation it `describes`. A statement counts for ten seconds at most, and no longer than the link to sminos it came over; it is judged in the step that sends. It is asked for only where the reader holds `P` itself.

`theirsAlone` is no right of its own: it only says whose something is that names nobody. It holds for the one owner by name of the enrolled machine, as every org state and certificate the endpoint still has says, and as its `owner-note.json` says: the first org and sole owner this machine had, or that it was ever shared, kept across an unenrollment. An org's machine is nobody's alone, also with one administrator. A note that can't be read counts as shared.

**With an older sminos**, which makes no such statement, this holds:

- What a device is sent without asking for terminal sessions is what it was before X8, by `P`'s own standing.
- "Dropped" is sminos's word. While its link is being restated, and while a session turns from a terminal's into MAWS's or back, an absent record is no such word (`RecordSource.knows`), and what hangs on it is left out.
- A device that asks is sent that as well, less what is known to be of a session its member may not view. What is only sent because it asked, a terminal session's, is left out.

**Searching ended conversations (G5).** A device adds `ended: true` to a typed `session.search` with `terminal` and `places` only on `rl2.search-ended`. Before the index is asked the host applies P6 to its inventory of dropped sessions, shared by readers, not derived from matches. The inventory lives only in that endpoint and is filled on demand from local sminos (`ownerships?` in bounded groups, or `ownership?` serially). A change of record, link or expiry cancels the evidence. At send each returned conversation must still have the same binding, no holder and the same fresh sminos statement. A winner is addressed by its conversation, not its old app row. Its name is included only if it belongs to that conversation. The words, the name and the session's last activity are not a listing. Coverage reports the filling, or what is not covered, never the number or presence of private matches.

**Ended history (X9).** For `history.window` and `history.find`, [P6](../doperpowers/specs/2026-12-30-rw10-g4-long-conversations-design.md#p6-who-may-read) applies now. The endpoint asks the local sminos link (`ownership?`) before reading and again after packing; a statement already requested before packing is not the latter. Alongside each it checks the engine host's process table. A member returning in between invalidates that read, even if the new right would also have done. A missing capability or uncertain answer confers no right.

`mayReadEnded` uses the record's literal member ids. Only for a final record naming no member, or no record, does it ask `theirsAlone` of the reader and this machine, and of every other machine the evidence names. That predicate is prepared with the ranks from the verified enrollment and certificate facts, including the retained states. Each adoption compares the owner note before pruning or replacing the chain: a second owner observed only between two heads or on the abandoned side of a recovery still counts.

`list` shows that a session is there, and its folder. Everything else in this document asks for `view` or more.

### Examples

*Alice's terminal runs `E1`; Bob may view it.* It asks for permission. Bob is sent the request under `E1`.

*Alice makes it private.* The request is taken from Bob, also when it was still waiting to be sent.

*She quits, and somebody takes `E1` up again in another terminal that Carol may view.* sminos says so a moment before the machine has dropped the first one's request. Carol isn't sent it: it was raised under launch `L1`, and `E1` runs under `L2`. When the second one asks, Carol gets that.

*The session goes to the background with the request open.* The record `P` names `E2` now. The request is still `E1`'s: Bob keeps it for as long as sminos holds `E1`, and who may view only `E2` never gets it. What `E2` asks comes under `E2`.

*Bob searches for a word that was said before that.* The hit is found under `P`, whose text is still `E1`'s. He gets it under `E1`. Once sminos has dropped `E1`, nobody is sent it until `E2` has a text of its own.

*A session MAWS runs was cleared: `P` named `E1` and names `E2`.* A failure from before is sent to whom may view `P`, and `E1` as well while sminos has a record of that. Once it is dropped, sminos still says whose it was: the machine's one owner loses nothing by a `/clear`, and Bob, who was given `P` since, isn't sent it.

## From a device

Ask only a machine whose endpoint lists `rl2.whose-session`. A device that doesn't ask is answered as before X8, by the record's own standing and with nothing of terminal sessions.

```jsonc
// what waits, on every session you may view
{ "t": "sub", "sub": "s1", "feed": "attention", "terminal": true, "cursor": null, "credit": 1048576 }
// → the snapshot. "terminal" includes terminal sessions in the list: add nothing of your own to it.
// An older endpoint passes the field by, and its snapshot doesn't have it.
// With rl2.terminal-coverage and rl2.ready-mark on both sides, even an empty list isn't an all-clear until
// ready follows the restated roster and its items (or a check finds no installation). A service pause takes
// that word back until the next ready. Without those names the snapshot itself remains the report.
{ "terminal": true,
  "items": [ { "id": "lane-a:E1:toolu_7", "appSessionId": "E1", "sessionId": "E1", "kind": "permission", … },
             { "id": "att-3", "appSessionId": "P9", "sessionId": "E9", "kind": "question", … } ],
  "silent": [],                                 // of those, what the machine announces to nobody
  "launches": { "lane-a:E1:toolu_7": "L1" },    // the launch a terminal's request was raised under: what an answer is bound to
  "groups": { "lane-a:E1:toolu_7": "P1" } }     // the group an item is of, where that isn't its `appSessionId`
// → each change. This `appSessionId` is not a session: it names the group, as the machine keeps them, all of whose items
//   these replace. Hold the items by group, and show each under its own `appSessionId`.
{ "appSessionId": "P1", "items": [], "silent": [], "launches": {} }

// session.search
{ "query": "needle", "terminal": true }
// → one hit per session, `appSessionId` its address. `lane` is there for a terminal's alone.
{ "hits": [ { "appSessionId": "E1", "snippet": "… the needle …", "lane": "A" }, { "appSessionId": "P9", "snippet": null } ], "indexing": false, "incomplete": false }

// attention.request, where the endpoint lists `rl2.terminal-requests`: one of those requests, by the group it is of
{ "appSessionId": "P1", "requestId": "toolu_7" }
// → what a card draws, and what an answer to it is held against. `{ "event": null }` for one that waits no more, one of
//   another launch than the one there now, and one the member may not view.
{ "event": { "kind": "permission.requested", "sessionId": "E1", … }, "asked": { "tool": "Bash", "launch": "L1", "appearance": "…", "inputSha256": "…" } }
```

**A hit at its message (RW10 G5).** On a machine that lists `rl2.search-places`, ask `session.search` with `terminal: true, places: true`. A hit in the text adds the X9 `place`: the conversation the index read, the public id of the message it quotes, the words and, where it has one, the text block. A change of terminal launch while the read is out drops the hit. A hit in both title and text keeps the title’s rank and the text’s place. A title alone opens the session as before. The flags about the index are for the reader’s scope too.

Text indexed by an earlier build has no message ids. A text hit then has an opaque `locate` instead. Only when the person opens it, ask again with the same input and that `locate`. The host does the same authorized search again before reading that transcript alone, on the same file stamp. It answers just that hit with its place or none. No offset leaves the machine. An older reader or a hit from a machine without this capability keeps today’s opening at the session.

To ask *about* a terminal session (its files, its Git, its tasks) there is `session.terminalRecord { "session": "E1" }`, which answers its record with the app session, and the commands that take that ([the design](../doperpowers/specs/2026-12-23-remote-terminal-records-design.md)). They place it by the same rule.

A **draft** can arrive before that record does. Under `rl2.terminal-tools`, `session.terminalDraft.get` and `.set` take the engine session (`session`) and use its current record on the host, never a successor found by following an old id. No record means unread, not empty. These are the same per-reader rows as app drafts. A write must name the revision it replaces (null for no row); clearing returns `{ cleared: revision }`, so even an offline edit can name the exact clear it started from.

## On the machine

- **Sending something of a session.** Know its engine session when you read it, not after: take it from the same read as the content (`sessionId` on an attention item and on a search hit, `launches` beside the items). Then `whose(ranks, seen, came, grade)`: null, or the lane and the address to send it under. `seen` is every placement you read or heard of the record since you began, so a move under the read narrows and never widens. Send in the same step as you ask. The launch of a request is that of the bridge child whose stream listed it, not the one last found at the socket.
- **Not knowing whose something is: say null.** An owner's mark and a name the person gave a session name an engine session for ownership only where the record never had another (`SessionStore.onlySession`). A mark's optional `markConversation` locates its original block for a separate history read; it grants no right and never replaces `sessionId`. A title that a move may have carried over names none. Never put the record's current engine session there.
- **Searching.** Ask who may view first, and look only through that (`within`, pairs of a record and an engine session, which the endpoint alone may name). What was found and then cut still takes a place under a limit, and an "incomplete" says that it was there.
- **Something that hangs on a record alone** (an artifact's link, a file): `holdsSession(ranks, placement, grade)`.
- **A folder** says no more than that a session is there: who may list a session is told the folder its record is in, and only who owns the machine or may start work there is told the others (`session.projects.list`).
- **What a record itself says of its conversation** (title, summary, last prompt, pull requests) is of `record.describes` where the record has that, else of `record.engineSessionId`; a title only where that conversation's own summary gave it. A summary of it goes to who holds the right on both. The record itself goes to who holds `P`, without its title, what was said and its pull requests where the one it `describes` isn't theirs (`withoutEarlier`).
- **It may stop being theirs later.** What waits in a queue is judged again at each change of a record and of the org's head (`accessChanged`, `session.changed`), and taken back.
- A new command that takes an app session and should serve terminal sessions: a row in `TERMINAL_RECORD_COMMANDS`, nothing else.
- Never place a session by its row's lane in a listing, by `launchedBy` or by the record's `holder`: they are said by others, later or of another process.

## Not here

Rights stricter than the session's stay as they are: a question sheet goes by its keeper (`sheet-standing.ts`), a board task's mark also needs an owner of the machine. X9's rule for an ended conversation gives no right to list it.
