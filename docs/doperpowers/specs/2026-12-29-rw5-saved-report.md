# The saved copy: report

The last part of RW5, [the current view of an app session](2026-12-24-rw5-current-view-design.md). It is bound word for word by the owner's first decision under "Trust and late delivery" in [the parent](2026-12-20-remote-workstation-design.md). It builds on [coming back to a session](2026-12-24-rw5-back-report.md) (in memory) and on [RW6's encrypted store](2026-12-28-rw6-wait-report.md).

## The page: what is saved, when, and what a person sees

X is the session's machine, "here" the person's Mac. A *copy* is what this Mac's disk holds of one session on X.

### In one paragraph

While X vouches for what a tab shows, its window hands main the newest of the conversation, reduced by an allow-list to what may be saved, and says what a copy could be kept under as it was read. Main refuses it unless that still holds, applies the same list again, and writes it if X says that the session is the person's alone. App and terminal sessions give one form of copy, because a window holds both as the same events. At a start the copy is drawn at once in the session's tab, as a transcript of its own, under a key of its own, that nothing continues: once the session's own transcript has something to draw, the copy is let go whole. So nothing in it can be taken for the present, and what was left out of it is never mixed into a live transcript. No lane in main, and no cursor, snapshot or state of one, knows that copies exist.

### What a copy holds

Each event of the transcript a window draws goes through `savedOf` (`src/shared/sessions/saved.ts`): in the window as it is handed over, in main before it is written, and once more as it is read, so an older copy is held to the newer list. It is written as a table over every kind of event and builds the event it returns from nothing, field by field. A new kind doesn't compile until it has a line there, and one that has none at run time is left out.

Four rules for a string: **words** (what somebody wrote, without the blocks of code quoted in it; whole up to 64 KB, then its beginning and how much is missing), **line** (one line of at most 256 characters, else left out: a name, a path, a description), **id** (at most 200 characters of the set ids are made of, else the event is left out), **one of** (a value from a fixed list). Numbers and flags are kept where the table names them.

**Files quoted in words.** A reply has its files, diffs and output in fences. A fence of more than one line is left out and its place says "12 lines not saved on this Mac"; a fence of one line (a command, a name) and inline code stay. A person's paste of under 20,000 characters goes into their message as plain text, and nothing in the event tells it from typed words. So in a person's message a fence of more than one line, and a run of more than 10 lines without a blank one, become the "added text" chip.

| Event | Kept | Left out |
| --- | --- | --- |
| Every event | its id, session, time, row | `reseeded` |
| One with an agent (`agentId`, `parentToolUseId`) | nothing | an agent's transcript |
| `user.message`, a person's own | the words they typed; for each picture, file, pasted block or quoted piece, a chip that says what it was and that it isn't saved | the thing itself; what looks pasted (above); everything in a tag (`<pasted_content>`, a comment's anchor and its lead, a selection, a command's output); of a message that carries an approval the call it quotes, of a relay all but what the person wrote |
| `user.message` with any other origin, or `isSynthetic` | nothing | the engine's own quote files and output |
| `peer.message` | that another session wrote, and "Not saved on this Mac" | its words and its name: they may not be this person's alone |
| `user.message` of a shell line (`bash`) | nothing | the command and its output |
| `assistant.block.complete`, text | words, model as a line | |
| the same, thinking, an API error or any other block | nothing | thinking quotes what was read |
| `assistant.block.delta` | nothing | its finished block has the words |
| `tool.use` | that a tool was called, and for a listed tool (below) its name and the fields named there | every other field; the name of a tool that isn't listed |
| `tool.result` | that it ended, whether as an error, how it was denied (one of), and that it only started an agent that works on | its content, structured form and spill path; of a question's result the answers to the questions it names are kept |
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

Beside the events: when X was last heard (the link's last message, not this Mac's clock, which runs on through a sleep), and where the reader was, as the id of a row and a distance. Nothing of the session's record: a tab draws without one, as a terminal session's does, and its title comes from the machines' lists, which this Mac keeps already.

A message whose words the window holds cut (an opening cuts old ones) can't be saved. The copy begins after the newest of those, as the transcript's rows do.

### When it is written

- A window hands over a session 5 s after it changed or its reader moved, then at most every 10 s, and at once as X stops vouching for it, as its last tab closes and as the window goes. Only what X vouches for (RW4's *current*, not `kept`) is handed over: never a copy, never a view on its way.
- **Under what it was read.** As a tab attaches its transcript, the window asks main what a copy could be kept under (`remote.keeps`). The answer is a digest of X's mark, the person, the machines' keys and a count of sign-outs in this run; main tells of each change of it. The hand-over names the digest that stood as the rows were read, and main refuses one that isn't the present one. A transcript whose digest changed is not handed over again until it is read anew. Main holds nothing for a permission that may come. The store looks at the mark once more as the file lands.
- **Main writes at most once a minute for each session**, the first time at once, and what waits is written at a quit. A crash loses the last minute of a busy session. The minute keeps an agent that works all day at 1,440 small files of at most 256 KB.
- Each event is reduced once and remembered, to a few hundred bytes. A hand-over joins those texts from the newest back, and stops at 256 KB: 6 ms the first time for a full copy, 0.3 ms after. Main's part of a full copy (the list again, the schema) is 7 to 20 ms once a minute at most, on this Mac under load. The file, its sync and the Keychain are asynchronous calls.
- **One write at a time** for a session, always the latest. A hand-over in which X vouches that nothing was said takes the copy away; one that merely has no words (all of them unread, or only calls) changes nothing.
- **Bounds:** the newest 256 KB of a session, 30 sessions, 4 MB together; the one written longest ago goes first, whatever is on a screen. Only copies count and only copies are evicted: a waiting message is another `kind`.

### What takes it away

RW6's rule and its store decide, and nothing here adds to them but the last three rows. The screen is told before the disk is seen to. A write names the statement it was allowed under; the store looks again as the file takes its place.

| Change | The disk | The screen |
| --- | --- | --- |
| X states "not yours", or another mark (shared, private, owner changed, also taken back) | that session's copy, at once | what is drawn from it is emptied in the same step; X is there, and its own view follows |
| X can't tell (null), or X is away | stays; nothing new is written | stays |
| Signed out, removed, another member, org or device | all copies and the key | the links end, and each tab forgets what it drew |
| X's keys changed, X left the org | X's copies | the same |
| X ended the access to the session, or to X | that copy, or X's | the same |
| The lists give it another owner or say that others see it too, or have it on another machine and not on X | that copy | the same as memory: emptied |
| Evicted | that file | stays; main still hears a later "no" for it, and says so |
| Replaced by a newer write | that file | nothing |

### When it is shown

Only where the session's own transcript has nothing to draw and main's memory doesn't have the session whole, and after three things: the org session has read whom it has signed in; that is the person the copy was kept for (`kept.mine`); the rule doesn't say no (`kept.stands`). With X silent `stands` is "unknown" and the copy is shown, as the parent allows. All of it is read from this Mac's disk, so nothing waits for a network. Where the Keychain asks the person, the window is up and the tab says what it said before; the copy is drawn when they have answered, if X hasn't by then.

Nothing is read from the Keychain while the disk holds nothing kept, and nothing is written before a session of the person's own on another machine is open. So a person who has none is never asked anything.

| State | The rows | The line above | Controls |
| --- | --- | --- | --- |
| Nothing here yet, or no copy | none | as today | as today |
| A copy, X away or not asked yet | the copy's, at rest, where the reader was | the link's own words, and "This is the conversation as of 2h ago" | none acts. Send opens for a message that can wait, as from any view once X is out of reach |
| A copy, X answers | the same | "Catching up with X…" after a second, as today | the same, Send too |
| X's session couldn't be read | the same | that it couldn't, with Retry | the same |
| X's word is in | X's; the copy is let go whole | none | open |

The age stands in the tab's line. Where a session is drawn without one (the floating card, a side thread), the copy says it itself.

**The change to X's own transcript.** The copy is let go in the step in which the session's own transcript has rows of the conversation, so no frame has neither; a session MAWS runs has them once its record is here too, since its pane draws nothing without one. Every row of a copy has the id the row has in the transcript, so the reader's place carries over as it does when a tab is come back to: the same row at the same height, and where the transcript begins later than that row, older content is read until it is there (five seconds at most, and not once the reader moved). While words of the copy are selected the change waits, ten seconds at most. The transcript is read back until it has something of the conversation; one that has nothing lets go of the copy only once X vouches for it, nothing older is left and nothing is unread. A read that failed, or one that brought only "Earlier history isn't available", never does. Where X's own transcript was there before the copy, as over a quick way, the reader is brought to their place in it.

No reader of the session's transcript finds the copy, because it isn't that transcript, and its rows name no session, so none of them looks up what the session is or waits for now: the side card, the task list, the Stop, the requests and the sidebar say what they say of a session this window has nothing of. The rows are drawn at rest and withhold every act. The copy holds no request and no status at all.

**A message under a copy** can be left to wait for X, also in a run in which X has said nothing. It is kept under the mark the copy was kept under, while that copy is on the disk, is of the person signed in, and X has said nothing since: any word of X's takes the mark's place, "I can't tell" too. X judges the mark once it is back, and as no view had the end of X's conversation, the message then asks. The box says "Ask a follow-up…", as over any conversation.

**What a line above moves.** The words above a conversation ("X doesn't answer") come and go. A reader who isn't at the end keeps their row where it was on the screen: the list scrolls by what the top of it moved, in the same frame, and over the change from a copy to X's own rows too. Only where nothing is left to scroll to, at the very top or in a conversation shorter than its pane, does the text move.

**The working mark** of a session on a machine out of reach stands still, muted, and is called "Running when last heard", on its row, its tab and its cards; it turned there before RW5 too.

**A row whose content was left out** keeps its place and its words ("Ran a command", "Edited router.ts"), and claims no outcome. One that ran as the copy was made reads "Run the tests · was running then", and its turn draws no end; an agent that worked then says the same. One whose turn ended without its result reads as stopped, as it does in the transcript. Opened, it says "Not saved on this Mac. It’s here once X answers." A turn's line counts no files and no changes. A tool that isn't listed reads "Used a tool".

### Machines on an older MAWS, and older apps here

X that states nothing gives no `under`: no copy. An app put back to RW6's version deletes these files by the same rule and reads none, because it asks for its own kind. A copy this build can't read is deleted.

### What a copy can't do

- A file quoted in prose, or a short paste without a fence, is kept: nothing tells it from words somebody wrote.
- The question of whose a session is, is about now. One that was shared and is the person's alone again keeps what others wrote in it, because no event says who sent it.
- With X away the place is not written down again: a second start returns to where the reader was when X was last there.
- After a change of whose the session is, a tab that stays open is not saved again until it is opened anew.
- A question asked through the sheet or `maws.ask` reads "Used a tool".
- It has no rows for what isn't in the table: notices, hooks, errors' words, thinking, side threads, messages an agent got from others.
- A subagent's own transcript, the diff, files, tasks and usage are not there while X is away.
- A disconnected Mac can't learn that access ended until it is connected again (the parent says so).

## Decisions, and why

- **The copy is a transcript of its own**, not rows put into the session's. RW4's delivery and RW5's return found most of their faults where something reads a kept view as the present. Here there is nothing to read: the key is another one and names no session.
- **What a copy was kept under is named before the content is read** (`remote.keeps`, `remote.kept`, `remote.save`). An earlier draft judged a hand-over by the mark at the time it arrived, so a window could hand over words read while the session was shared.
- **The table is over kinds and fields, and applied three times.** A test puts marked content into every excluded place of an app session, a terminal session, an agent's transcript and an unknown tool, and reads the decrypted bytes.
- **Files quoted in a message** were in the first draft. The owner keeps "project files, diffs, command output" off the disk, and most of what a reply quotes in a fence is one of these.
- **Numbers.** 5 s and 10 s for a hand-over, a minute for a write, 256 KB for a session, 30 sessions and 4 MB together. A copy is what a person reads first after a start: 256 KB is several screens above the end even of a session of long replies. A minute is what a crash may cost, and what keeps a session at work all day from being written thousands of times.
- **The session cards stand beside a copy.** They open for any session this window knows, and a conversation gives way to them by up to 136 px. Without them the text went sideways as X answered. The Environment card says which machine it is and that the details come with it.
- **No hub, wire or RL2 change.** What X says of whose a session is came with RW6.

## Measured

On a hosted Mac at a load near 14, with a session of 3 MB and a quick way to X (40 ms there and back), 12 starts each. Milliseconds from the window's first frame to the first readable rows of the restored tab, the median and the range:

| | X there | X away |
| --- | --- | --- |
| Master ([run](https://github.com/SSFSKIM/MAWS/actions/runs/52382789704)) | 551 (411 to 649) | never |
| With a copy ([run](https://github.com/SSFSKIM/MAWS/actions/runs/52373230041)) | 349 (254 to 613) | 310 (275 to 405) |
| A session of this Mac's own, on master, at half the load | 400 (333 to 501) | |

- **The 100 ms are not met, by a copy or by any tab.** What is left is the window's own start: its first frame is an empty shell, and the lists, the layout and the transcript's code come after it. Main answers the ask for a copy in 16 to 42 ms. A tab from another machine is now as quick after a start as one of this Mac's own, or quicker.
- With X there, two of the 12 starts had X's own rows before a copy was read, and drew none.
- The age stands in the same frame as the rows. An earlier build had it 100 to 190 ms before them.
- **The change to X's own rows**, frame by frame in the end-to-end scene: the reader's row stands at one height of the window in every frame, though the line above it goes, and no frame is without rows.

## Reviews

The page had one adversarial read before the build. The whole branch went through the panel (`xhigh`), which returned 35 findings; the fixes through two reviews at `high` and one at `low`, each on its own range. What they found came from three places:

- **What may be kept, seen from one side only.** The mark says whose a session is, and the machines' lists say it too, with others on it. Both are asked now, and the lists' "no" is acted on as they were when they said it.
- **The moment of the change.** The first build didn't carry the place at all, because views that withhold acts keep none; nor did it load the view that takes over before letting go of the one there. An end-to-end scene now looks at every frame.
- **Words that are not the person's.** Approvals quote the call they allow, relays and hand-backs carry another session's text, and a message can hold a tag inside another. The person's own part is taken out by the readers that draw those rows, not by a second set of rules.

## Friction

- Macs on the hosted runners were waited for by the hour, so the end-to-end scene's faults were found one a run.
- ci-gate refused a push over an "open ci-kit alert" once. The cause was a probe of mine, a group named without its script, and naming it cleared the refusal.
- A scroll set from a test is undone while a reader's place is held. The scene turns the wheel, as a person does.
