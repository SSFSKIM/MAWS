# A right sidebar that says how the session stands

Status: approved by the owner on 2026-12-23 ("Build it", with the agents' tree as a card of its own; "What changes" when pressed). Picture: [mockups/right-panel.html](../../../mockups/right-panel.html).

## Purpose

The owner directs many sessions and reads outcomes, not code. Beside a conversation the right side should answer, without scrolling: what is it doing or how did it end, what does it need from me, what has it made, what is still running. Claude Desktop's cards show results and pull requests and stay beside an open pane; ours vanish when any tab opens, forget what was made and hide what failed. Neither says what the session is doing or how it ended.

## Binding

1. **The cards never disappear because a tab opened.** With room (a chat of at least 540 px beside tab and cards) they stand beside it. Without room, one line over the tab gives the state, the activity and time, and counts of what waits, runs and failed; pressing it opens the same cards over the tab, Escape or a press outside closes them. A person who closed the sidebar still sees nothing.
2. **The order is outcome first:** Now; what waits on the person (requests, blocked calls, tasks); Agents; Made; Pull requests; Background; then the quiet lines Environment and Context. A usage limit and a connector appear only when one is near or broken. A card with nothing in it is not drawn.
   **Answering from a card** (2026-12-23, the owner's picture; charter §5.1 and its Decision Log of that date). A waiting permission has Allow and Deny on the card, and a task Open and Done. Allow is the chat form's "Allow once" and Deny its plain Deny: nothing lasting is given from a card. They are there only while the card shows the whole of what is asked, uncut, in at most some eight lines: a shell command, or a tool that only reads. They answer only the pointer's own press on a block that has stood where it is, whole and uncovered, for a moment, so a request that came or moved under the pointer is never answered; a key on either goes to the request, and neither is a default. Anything longer, of another kind, or with an argument the card does not say has Review, which goes to it. Done does what the Tasks page's Done does, by the same path; a task with a note begun has only Open.
3. **Now** says the activity and how long the turn has run; the current step when the session keeps steps; the last message written to the person, else the last line, and when. When stopped: that it finished, was stopped or failed, when and how long it took, and every failure still standing by the tool rows' rule, each press going to its row.
4. **Made** lists artifacts, documents, pictures and files handed to the person, newest first, after the turn and the session end. Source files are not results; the card does not claim to list every changed file.
5. **Pull requests** lists every one the session opened, each with the one thing in its way. Merged and closed ones fold into a count. Pressing opens its tab; acting on it keeps today's questions.
6. **Agents** keep a card of their own (the owner, 2026-12-23: a tree apart from other background work, opened and closed often). It is the whole tree: each agent's mark, name, one line of what it does or found, and time; an arrow opens the agents under it, pressing the agent opens its own transcript. Folded, its heading still says how many run, wait and failed. Whether it is folded, and which branches are open, is kept for the session, across restarts. A branch is closed until the person opens it, with the number running under it; a control on the heading, or its ⌥-click, opens or closes all of them. It stays, folded, after the last agent ends, until the session's next turn that starts none.
7. **Background** is one list of the rest: commands, sessions it started, scheduled prompts, in the order they started, so nothing moves under the pointer. A command's row opens its last output in place, live while visible; Stop is on the row, behind the existing question where there is one. Finished ones fold into a count; a failure stays named until seen.
8. **Five states, one component, every card and tab:** reading; nothing yet; could not read, with the reason and Try again; the other machine is away, with when it was last seen and what will come back; not offered there, with why and what to do. Never a blank, a dash, or a wait without an end. A remembered count holds the place while reading, so cards do not jump.
9. **Nothing here costs an idle session anything.** What is not on screen reads nothing; a hidden sidebar holds no watch.
10. Session info stays as the place for the details.

## Where it comes from

Nothing in the cards is written by a model. Now reads the session's own events, as the sidebar does: the running tool call and its description, the turn's start and end, the steps the session keeps itself, the last message it sent to the person or its last line of text, and failed calls by the tool rows' rule. Agents, commands and scheduled prompts come from the engine's task list, or for a session held by a terminal from its transcript and its bridge. Made comes from the artifact library and the files the session wrote. Pull requests come from the record of what the session opened and from GitHub. A fact the source does not hold is left out.

## What changes, on a pull request

The owner's answer, 2026-12-23: written when the person presses, never by itself. This adds to the pull request design, which had left an AI-written tour out.

A button on the pull request's view writes a short account for someone who does not read code: one sentence, then at most a few entries of *when*, *before*, *now*. It is kept by the head commit. When the pull request has moved on it says so and offers to write it again. It names what it did not read in full, says it was written by a model, and shows an honest error with Try again. The pull request's text and code are a stranger's: they are data to the model, which has no tools, no session's context and no network of its own, and what it answers is drawn as text only.

What was settled in building it (2026-12-23):

- **The call is the engine's own.** Titles and side questions are asked of a session's running engine, and here there is no session, so main starts the same binary once (`src/main/pulls/account-engine.ts`), by the route this Mac's sessions take, for one answer. No route stands in for one that does not answer. It has no tools, servers, skills, hooks, plugins or instructions, an empty folder of its own, and leaves no transcript. The person's own settings file is the one thing still read, since their login and address are in it.
- **Having no tools is not enough.** The engine reads a file that its input mentions as `@path` by itself, before any model, so a stranger's text could have sent a file of this Mac along. That is switched off for this call, and the material keeps no such mention. A test against the engine should go with any change to what it is given.
- **This Mac writes it**, whichever machine the session is on: the pull request is read here, with this Mac's `gh`.
- **The title, the description and the changed lines go in; comments do not.** They are others' opinions of the change, and the account is of the change.
- **At most about 120,000 characters of changed lines**, the small files whole, then an even share, with tests, documents, locks and built files last. What was not given whole is counted by MAWS, never asked of the model.
- **Nothing is written over commits not looked at.** While the bar says new commits arrived, the account is marked old and can be written again once they are shown.

## Provisional

- The step line opens the session's steps with its latest plan above them.
- A published artifact opens its tab by itself once, never when the person has made a choice in the sidebar since the turn began.
- Hiding and reordering cards, and cards drawn by mods, wait until the new order has been used.

## Acceptance

- On a session run by MAWS, one held by a terminal, and each of those on another machine, every card and tab shows its content or one of the five states, with the reason a person can act on.
- With a wide tab open at 1440 px, the state line is there and a new request appears on it without a press.
- After a finished turn with a failed command, the failure is named in Now and in Background without scrolling the conversation.
- With the sidebar closed, no read or watch of its cards is running.
- A pull request whose text tells the model to do something else yields an account or a refusal, never an action.

## Progress

- 2026-12-23: approved. Built on `ux-right-panel` (the cards, the line, the five states) and `ux-pr-changes` (What changes).
- 2026-12-23: the cards, the line and the five states are built, reviewed once, and looked at beside the picture in both themes.
- 2026-12-23: `ux-tool-rows` merged. What still fails is named in Now from the turn's own last line in the conversation, so the card and the line cannot disagree.

## Outcomes & Retrospective

What a person sees that the picture does not show, and why:

- **Titles.** The block of what waits is called "Waiting for you", the words the app had for it, and holds the tasks that block the work too. The session's other tasks stand in "Tasks for you" under it, three at most.
- **While it waits for the person, Now's time is the wait's**, since the oldest request, and not the turn's: beside "Waiting for you" the turn's would read as the wait. A blocking task or a question on the sheet does not make a working turn read as waiting; the box under Now says those.
- **Allow and Deny stand only where the card shows the whole request.** Everything else has "Review", which goes to the chat (Binding 2; the charter's Decision Log). Only a pointer's press on a block that stood still counts, so a card that moves under the hand answers nothing.
- **No Stop on a scheduled prompt or a session it started.** Stop is on commands alone; a prompt's row goes to the call that made it and a session's row to that session.
- **Two halves of a split are two chats.** The cards beside a tab need 540 px for each, so with a split they become the line sooner.
- **Sources** in Context are the latest ones, from the loaded part of the conversation, and the heading says so.
- **A usage limit is said only of an account the session is known to spend.** For a session nobody verified, and for one that another machine's relay serves, nothing is said.

Provisional, as built: a published artifact does not open its tab by itself.

What each card holds while it is on screen: the session's one transcript attachment, shared with the chat; the watch of its agents and tasks; its bridge; the listing of the sessions it started; its library list; its pull requests' states; the task board; git on its checkout; and an open command's output, read again every two seconds while it runs. Off screen, none.

What building it taught: the render budget found more than the reading did. Cards that redrew at every frame, a hold given back twice, and lists drawn again though they said the same were all invisible in the code and plain in the count. The scene of a session on another machine whose bridge has not joined was wrong more than once; "not heard yet" has to be its own answer, never "not running".
