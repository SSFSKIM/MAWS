# The saved copy: report

The last part of RW5, [the current view of an app session](2026-12-24-rw5-current-view-design.md). It is bound word for word by the owner's first decision under "Trust and late delivery" in [the parent](2026-12-20-remote-workstation-design.md). It builds on [coming back to a session](2026-12-24-rw5-back-report.md) (in memory) and on [RW6's encrypted store](2026-12-28-rw6-wait-report.md).

## The page: what is saved, when, and what a person sees

X is the session's machine, "here" the person's Mac. A *copy* is what this Mac's disk holds of one session on X.

### In one paragraph

While X vouches for what a tab shows, its window hands main the newest of the conversation, reduced by an allow-list to what may be saved. Main holds it to the same list again, and writes it if X says that the session is the person's alone. App and terminal sessions give one form of copy, because a window holds both as the same events. At a start the copy is drawn at once in the session's tab, as a transcript of its own, under a key of its own, that nothing continues: once the session's own transcript has something to draw, the copy is let go whole. So nothing in it can be taken for the present, and what was left out of it is never mixed into a live transcript. No lane in main, and no cursor, snapshot or state of one, knows that copies exist.

### What a copy holds

Each event of the transcript a window draws goes through `savedOf` (`src/shared/sessions/saved.ts`): in the window as it is handed over, in main before it is written, and once more as it is read, so an older copy is held to the newer list. It is written as a table over every kind of event and builds the event it returns from nothing, field by field. A new kind doesn't compile until it has a line there, and one that has none at run time is left out.

Four rules for a string: **words** (what somebody wrote; whole up to 64 KB, then its beginning and how much is missing), **line** (one line of at most 256 characters, else left out: a name, a path, a description), **id** (at most 200 characters of the set ids are made of, else the event is left out), **one of** (a value from a fixed list). Numbers and flags are kept where the table names them.

| Event | Kept | Left out |
| --- | --- | --- |
| Every event | its id, session, time, row | `reseeded` |
| One with an agent (`agentId`, `parentToolUseId`) | nothing | an agent's transcript |
| `user.message`, a person's own | the words they typed; for each picture, file, pasted block or quoted piece, a chip that says what it was and that it isn't saved | the thing itself; everything in a tag (`<pasted_content>`, a comment's anchor and its lead, a selection, a command's output) |
| `user.message` with any other origin, or `isSynthetic` | nothing | the engine's own quote files and output |
| `peer.message` | that another session wrote, and "Not saved on this Mac" | its words and its name: they may not be this person's alone |
| `user.message` of a shell line (`bash`) | nothing | the command and its output |
| `assistant.block.complete`, text | words, model as a line | |
| the same, thinking, an API error or any other block | nothing | thinking quotes what was read |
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
| Everything else: hooks, dialogs, elicitations, tasks, workflows, progress, summaries, errors, notices, usage, plugins, `maws.*`, `side.thread.*`, `frame.unknown`, `session.*` | nothing | |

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

Beside the events: when the copy was last known to be X's word. Nothing of the session's record: a tab draws without one, as a terminal session's does, and its title comes from the machines' lists, which this Mac keeps already. Where the reader was is kept by the window, as the id of a row.

A message whose words the window holds cut (an opening cuts old ones) can't be saved. The copy begins after the newest of those, as the transcript's rows do.

### When it is written

- A window hands over a session 5 s after it changed, then at most every 10 s, and at once as X stops vouching for it, as its last tab closes and as the window goes. Only what X vouches for (RW4's *current*, not `kept`) is handed over: never a copy, never a view on its way.
- **Main writes at most once a minute for each session**, the first time at once, and what waits is written at a quit. A crash loses the last minute of a busy session. The minute keeps an agent that works all day at 1,440 small files of at most 256 KB.
- Each event is reduced once and remembered, to a few hundred bytes. A hand-over joins those texts from the newest back, and stops at 256 KB. The file, its sync and the Keychain are asynchronous calls.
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

Only where the session's own transcript has nothing to draw, and after three things: the org session has read whom it has signed in; that is the person the copy was kept for (`kept.mine`); the rule doesn't say no (`kept.stands`). With X silent `stands` is "unknown" and the copy is shown, as the parent allows. All of it is read from this Mac's disk, so nothing waits for a network. Where the Keychain asks the person, the window is up and the tab says what it said before; the copy is drawn when they have answered, if X hasn't by then.

Nothing is read from the Keychain while the disk holds nothing kept, and nothing is written before a session of the person's own on another machine is open. So a person who has none is never asked anything.

| State | The rows | The line above | Controls |
| --- | --- | --- | --- |
| Nothing here yet, or no copy | none | as today | as today |
| A copy, X away or not asked yet | the copy's, at rest, where the reader was | the link's own words, and "This is the conversation as of 2h ago" | none acts. Send opens for a message that can wait, as from any view once X is out of reach |
| A copy, X answers | the same | "Catching up with X…" after a second, as today | the same, Send too |
| X's word is in | X's; the copy is let go whole | none | open |

No reader of the session's transcript finds the copy, because it isn't that transcript: the side card, the task list, the Stop, the requests and the sidebar say what they say of a session this window has nothing of. The rows are drawn at rest and withhold every act. The copy holds no request and no status at all.

**A row whose content was left out** keeps its place and its words ("Ran a command", "Edited router.ts"), and claims no outcome. Opened, it says "Not saved on this Mac. It’s here once X answers." A turn's line counts no files and no changes. A tool that isn't listed reads "Used a tool".

### Machines on an older MAWS, and older apps here

X that states nothing gives no `under`: no copy. An app put back to RW6's version deletes these files by the same rule and reads none, because it asks for its own kind. A copy this build can't read is deleted.

### What a copy can't do

- It has no rows for what isn't in the table: notices, hooks, errors' words, thinking, side threads, messages an agent got from others.
- A subagent's own transcript, the diff, files, tasks and usage are not there while X is away.
- A disconnected Mac can't learn that access ended until it is connected again (the parent says so).
