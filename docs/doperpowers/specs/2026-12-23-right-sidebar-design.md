# A right sidebar that says how the session stands

Status: proposed, waiting for the owner. Picture: [mockups/right-panel.html](../../../mockups/right-panel.html).

## Purpose

The owner directs many sessions and reads outcomes, not code. Beside a conversation the right side should answer, without scrolling: what is it doing or how did it end, what does it need from me, what has it made, what is still running. Claude Desktop's cards show results and pull requests and stay beside an open pane; ours vanish when any tab opens, forget what was made and hide what failed. Neither says what the session is doing or how it ended.

## Binding

1. **The cards never disappear because a tab opened.** With room (a chat of at least 540 px beside tab and cards) they stand beside it. Without room, one line over the tab gives the state, the activity and time, and counts of what waits, runs and failed; pressing it opens the same cards over the tab, Escape or a press outside closes them. A person who closed the sidebar still sees nothing.
2. **The order is outcome first:** Now; what waits on the person (requests, blocked calls, tasks); Agents; Made; Pull requests; Background; then the quiet lines Environment and Context. A usage limit and a connector appear only when one is near or broken. A card with nothing in it is not drawn.
3. **Now** says the activity and how long the turn has run; the current step when the session keeps steps; the last message written to the person, else the last line, and when. When stopped: that it finished, was stopped or failed, when and how long it took, and every failure still standing by the tool rows' rule, each press going to its row.
4. **Made** lists artifacts, documents, pictures and files handed to the person, newest first, after the turn and the session end. Source files are not results; the card does not claim to list every changed file.
5. **Pull requests** lists every one the session opened, each with the one thing in its way. Merged and closed ones fold into a count. Pressing opens its tab; acting on it keeps today's questions.
6. **Agents** keep a card of their own (the owner, 2026-12-23: a tree apart from other background work, opened and closed often). It is the whole tree: each agent's mark, name, one line of what it does or found, and time; an arrow opens the agents under it, pressing the agent opens its own transcript. Folded, its heading still says how many run, wait and failed. Whether it is folded, and which branches are open, is kept for the session. It stays, folded, after the last agent ends, until the session's next turn that starts none.
7. **Background** is one list of the rest: commands, sessions it started, scheduled prompts, in the order they started, so nothing moves under the pointer. A command's row opens its last output in place, live while visible; Stop is on the row, behind the existing question where there is one. Finished ones fold into a count; a failure stays named until seen.
8. **Five states, one component, every card and tab:** reading; nothing yet; could not read, with the reason and Try again; the other machine is away, with when it was last seen and what will come back; not offered there, with why and what to do. Never a blank, a dash, or a wait without an end. A remembered count holds the place while reading, so cards do not jump.
9. **Nothing here costs an idle session anything.** What is not on screen reads nothing; a hidden sidebar holds no watch.
10. Session info stays as the place for the details.

## Where it comes from

Nothing in the cards is written by a model. Now reads the session's own events, as the sidebar does: the running tool call and its description, the turn's start and end, the steps the session keeps itself, the last message it sent to the person or its last line of text, and failed calls by the tool rows' rule. Agents, commands and scheduled prompts come from the engine's task list, or for a session held by a terminal from its transcript and its bridge. Made comes from the artifact library and the files the session wrote. Pull requests come from the record of what the session opened and from GitHub. A fact the source does not hold is left out.

## Asked separately

"What changes" on a pull request: when, before, now, in plain words, written by a model on press, kept by commit, marked when out of date or not fully read. The pull request design left the AI-written tour out; the owner decides.

## Provisional

- The step line opens the session's steps with its latest plan above them.
- A published artifact opens its tab by itself once, never when the person has made a choice in the sidebar since the turn began.
- Hiding and reordering cards, and cards drawn by mods, wait until the new order has been used.

## Acceptance

- On a session run by MAWS, one held by a terminal, and each of those on another machine, every card and tab shows its content or one of the five states, with the reason a person can act on.
- With a wide tab open at 1440 px, the state line is there and a new request appears on it without a press.
- After a finished turn with a failed command, the failure is named in Now and in Background without scrolling the conversation.
- With the sidebar closed, no read or watch of its cards is running.
