# The saved copy: report

The last part of RW5, [the current view of an app session](2026-12-24-rw5-current-view-design.md). It is bound word for word by the owner's first decision under "Trust and late delivery" in [the parent](2026-12-20-remote-workstation-design.md). It builds on [coming back to a session](2026-12-24-rw5-back-report.md) (in memory) and on [RW6's encrypted store](2026-12-28-rw6-wait-report.md).

## The page: what is saved, when, and what a person sees

X is the session's machine, "here" the person's Mac. A *copy* is what this Mac's disk holds of one session on X.

### In one paragraph

Main makes a copy of each session it follows on another machine, if X says that the session is the person's alone. The copy holds the recent conversation in one form for app and terminal sessions, made by an allow-list. At a start it is drawn at once in the session's tab, as a view of its own that no machine continues: it is only ever replaced, whole, by what X says. So nothing in it can be taken for the present, and what was left out of it can never be mixed into a live transcript.

### What a copy holds

Main turns what X sent into the events the window draws (an app session's come as events; a terminal's rows go through the same mapping the window uses), and passes each event through `savedOf` (`src/shared/sessions/saved.ts`). It is written as a table over every kind of event and builds the event it returns from nothing, field by field. A new kind doesn't compile until it has a line there, and one that has none at run time is left out.

Four rules for a string: **words** (what somebody wrote; whole up to 64 KB, then its beginning and how much is missing), **line** (one line of at most 256 characters, else left out: a name, a path, a description), **id** (at most 200 characters of the set ids are made of, else the event is left out), **one of** (a value from a fixed list). Numbers and flags are kept where the table names them.

| Event | Kept | Left out |
| --- | --- | --- |
| Every event | its id, session, time, row | `reseeded` |
| One with an agent (`agentId`, `parentToolUseId`) | nothing | an agent's transcript |
| `user.message`, a person's own | the words they typed; for each picture, file, pasted block or quoted piece, a chip that says what it was and that it isn't saved | the thing itself; everything in a tag (`<pasted_content>`, a comment's anchor and its lead, a selection, a command's output) |
| `user.message` with any other origin, or `isSynthetic` | a message from another session: a chip saying so. Else nothing | its words: another session's may not be this person's alone; the engine's own quote files and output |
| `user.message` of a shell line (`bash`) | nothing | the command and its output |
| `assistant.block.complete`, text | words, model as a line | |
| the same, thinking or any other block | nothing | thinking quotes what was read |
| `assistant.block.delta` | nothing | its finished block has the words |
| `tool.use` | that a tool was called, and for a listed tool (below) its name and the fields named there | every other field; the name of a tool that isn't listed |
| `tool.result` | that it ended, whether as an error, how it was denied (one of) | its content, structured form and spill path |
| `question.requested`, `question.answered` | the question, its header, each choice's label and description; the answers | a choice's `preview` |
| `plan.requested`, `plan.resolved` | the plan; its outcome and the person's words on it | the call's input |
| `turn.started`, `turn.ended` | origin and result as a line, times, counts, cost, usage | `resultText`, `errors`, `permissionDenials` |
| `subagent.started`, `subagent.finished` | what it is called, its type, how it ended | its prompt, summary, output file, reason |
| `boundary.compaction`, `.reset`, `.retraction`, `.rewind` | ids and numbers, the trigger as a line | reason and prefilled text |
| `command.lifecycle`, `queue.transition`, `process.exited` | ids, one-ofs, numbers | |
| `permission.requested`, `permission.resolved` | nothing | input, suggestions: a request is never made again from a copy |
| Everything else: hooks, dialogs, elicitations, tasks, workflows, progress, summaries, errors, notices, usage, plugins, `maws.*`, `peer.message`, `side.thread.*`, `frame.unknown`, `session.*` | nothing | |

Listed tools, and what is kept of their input. Any other tool, each MCP one among them, is "a tool": no name, no input.

| Tool | Kept |
| --- | --- |
| `Read`, `Edit`, `MultiEdit`, `Write`, `LS`, `Glob`, `Grep`, `NotebookRead`, `NotebookEdit` | the path, as a line |
| `Bash` | its description, as a line; never the command, which can carry a file |
| `WebFetch`, `WebSearch`, `TodoWrite` | the name alone |
| `Agent`, `Task` | description, type, name, as lines |
| `Skill` | the skill's name, as a line |
| `ExitPlanMode` | the plan |
| `AskUserQuestion` | as `question.requested` |
| the to-human message tools (`MESSAGE_TOOLS`) | the message: what the agent wrote to the person |

Beside the events: the session's title, folder, model, effort and mode, which the tab's frame needs, as lines, from an allow-list of the record's fields; the rest of the record is filled with what says nothing. When the copy was last known to be X's word. Where the reader was is kept by the window, as the id of a row.

A message whose words this Mac never held whole (an opening cuts old ones) can't be saved. The copy begins after the newest of those, as the transcript's rows do. What the window reads of older work passes through main and fills them.

### When it is written

- A copy is written for each session with an open tab, and once more as its last tab closes and at a quit. Not for a view that isn't X's word: one that is itself a copy, or not yet current.
- **At most one write a minute for each session**, the first 5 s after something changed. A crash loses the last minute of a busy session. The 5 s gather a reply's rows into one write; the minute keeps an agent that works all day at 1,440 small files of at most 256 KB. A write of the same bytes is not made.
- Each event is reduced as it passes, to a few hundred bytes. A write joins those texts, so nothing is walked again. The file, its sync and the Keychain are asynchronous calls.
- **Bounds:** the newest 256 KB of a session, 30 sessions, 4 MB together; the one written longest ago goes first. Only copies count and only copies are evicted: a waiting message is another `kind`.

### What takes it away

RW6's rule and its store decide, and nothing here adds to them but the last two rows. A write names the statement it was allowed under; the store looks again as the file takes its place.

| Change | The disk | The screen |
| --- | --- | --- |
| X states "not yours", or another mark (shared, private, owner changed, also taken back) | that session's copy, at once | what is drawn from it is emptied in the same step; X is there, and its own view follows |
| X can't tell (null), or X is away | stays; nothing new is written | stays |
| Signed out, removed, another member, org or device | all copies and the key | the links end, and each tab forgets what it drew |
| X's keys changed, X left the org | X's copies | the same |
| X ended the access to the session, or to X | that copy, or X's | the same |
| The lists give it another owner, or have it on another machine and not on X | that copy | the same as memory: emptied |
| Evicted; replaced by a newer write | that file | nothing: what is drawn is in memory |

### When it is shown

Only where nothing newer is here (a copy in memory goes first), and after three things: the org session has read whom it has signed in; that is the person the copy was kept for (`kept.mine`); the rule doesn't say no (`kept.stands`). With X silent `stands` is "unknown" and the copy is shown, as the parent allows. All of it is read from this Mac's disk, so nothing waits for a network. Where the Keychain asks the person, the window is up and the tab says what it said before; the copy is drawn when they have answered, if X hasn't by then.

Nothing is read from the Keychain while the disk holds nothing kept, and nothing is written before a session of the person's own on another machine is open. So a person who has none is never asked anything.

| State | The rows | The line above | Controls |
| --- | --- | --- | --- |
| Nothing here yet, or no copy | none | as today | as today |
| A copy, X away or not asked yet | the copy's, at rest, where the reader was | the link's own words, and "This is the conversation as of 2h ago" | none acts. Send opens for a message that can wait, as from any view once X is out of reach |
| A copy, X answers | the same | "Catching up with X…" after a second, as today | the same, Send too |
| X's word is in | X's; the copy is let go whole | none | open |

A copy is RW4's *last known* with `kept`, the one field every reader asks already: no turn runs, no request can be answered, Stop is closed, the side card says what the tab says. The copy holds no request and no status at all.

**A row whose content was left out** keeps its place and its words ("Ran a command", "Edited router.ts"), and claims no outcome. Opened, it says "Not saved on this Mac. It’s here once X answers." A turn's line counts no files and no changes. A tool that isn't listed reads "Used a tool".

### Machines on an older MAWS, and older apps here

X that states nothing gives no `under`: no copy. An app put back to RW6's version deletes these files by the same rule and reads none, because it asks for its own kind. A copy this build can't read is deleted.

### What a copy can't do

- It has no rows for what isn't in the table: notices, hooks, errors' words, thinking, side threads, messages an agent got from others.
- A subagent's own transcript, the diff, files, tasks and usage are not there while X is away.
- A disconnected Mac can't learn that access ended until it is connected again (the parent says so).
