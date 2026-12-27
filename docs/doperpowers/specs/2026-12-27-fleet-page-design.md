# The Fleet page

One page of the app from which the person watches every session and serves the ones that need them. It takes the Inbox's place and the Overview's.

**The owner's words** (their note, and their sheet, 2026-12-27): "I'm guessing this would replace today's inbox too, by integrating them all into Fleet/inbox/task/question page." On the drawing: "Build it", with "the session triage It's just same as the sidebar — Needs attention. Working. Snoozed. Completed."

**The drawing** is `mockups/fleet/fleet.html`: open it in a browser, it can be used. Its names and texts are invented; where it differs from this text, this text holds. It replaces, for the app, FV6 of doperpowers' `docs/doperpowers/specs/2026-11-28-fleet-view-design.md` (whose R40 had dropped it) and builds on `2026-12-22-attention-sidebar-design.md` (places, acts, keys) and `2026-12-25-inbox-design.md` (messages, questions, tasks).

## Purpose

Some hundred and fifty sessions are open over a dozen projects and two Macs, about sixty of them running, and forty of those belong to teams whose lead alone the person talks to. Today the sidebar lists each of them alike, so on an ordinary day one project shows 23 sessions with something unread, of which the person would read seven. What limits how many sessions can work for them is how cheaply they can serve them. After this work they open one page, see on one screen which projects, teams and sessions need them, read and answer beside the list without opening a session, start and put away sessions there, and go through all messages, questions or tasks where they prefer to clear a kind at once.

It must not be dense (two earlier prototypes were refused as "too dense / busy"), move things about by itself, hide something that waits, or need upkeep to stay tidy.

## Progress

- [x] (2026-12-27) Design approved by the owner; this document written.
- [ ] Architectural spec review folded.
- [ ] Teams and channels: the machine's half, the one rule, the sidebar.
- [ ] The page, its four parts, and what it retires.
- [ ] Whole-branch review; on master.
- [ ] A staging app, tried by the owner.

## Design

### Words

- **Lead, member, team.** A session started by another session (sminos's `origin.spawnerSession`, followed through hand-offs, `former`) is a **member** of the team of the farthest ancestor it can be followed to through sessions in the same block that are themselves in Needs attention or Working by their own facts. That ancestor is the **lead**. A team has no other source and no upkeep; the person may move a session into or out of one by hand (below), and that holds over the derivation.
- **Block.** One project's part of the page, under the group a session is listed in today (`GroupKey`, `src/renderer/src/triage/places.ts`).
- **Place.** Needs attention, Working, Snoozed (Quiet inside it), Completed: the sidebar's four, from the one rule, and no fifth.

### One rule still decides the place [binding]

`placeOf` stays the only place that decides, and takes one more fact: whether the session is a member.

- **What a member says does not raise it.** Its message leaves it in Working and is counted on its team's line. *The owner chose this over raising it when it asks for something in bold italics, and over raising it always.*
- **What waits still raises it:** a question, a permission, a plan, a blocking task, a standing error, a snooze that ran out. It is then listed on its own under Needs attention with its lead's name, wherever its team is folded.
- **An answer to the person raises it as today.** Where the person prompted the member themselves, the end of the turn they opened is an answer they wait for.
- **A team never hides anyone.** A lead that is snoozed, completed, quiet or archived leads nobody: its members stand for themselves until it is back. A lead's own place is never decided by its members. *Why:* a team under a closed heading would be a place where a message is lost. A cycle or an ancestor MAWS does not know ends the climb.
- What is not known is not guessed: where lineage cannot be read (no sminos, one too old, a failed read), there are no teams and everything is as today, and a failed read keeps the last teams rather than dissolving them.

The sidebar, the page, a project's block, counts and notices all read that one answer. Needs attention's count is the sessions listed there; Working's is every session at work, those folded in teams included.

### Teams in the sidebar [binding]

Both of the sidebar's views fold a team under its lead: one line, the lead's, with a chevron and the number in the team; its members under it when opened. In Attention the lead stands under Needs attention or Working by its own place. A member that needs the person stands on its own as above. Folds are remembered. What nests today (side threads, forks) still does. Search finds a member as any session.

### The page [binding where the drawing shows it]

A row **Fleet** stands where Inbox stood, with the same two numbers: what waits, and unread messages, a member's messages not among them. The page's bar has four parts, **Fleet, Messages, Questions, Tasks**, with their counts. It is a page like the others, beside the sidebar or as a tab beside a chat. Opened beside the sidebar it folds the sidebar away and brings it back when the person leaves, without changing what they had stored; the sidebar's button still shows it. As a tab it folds nothing. Every count equals what its list shows.

**Fleet.** Blocks in columns, as many as fit (three at the drawing's width, one when narrow).

- A block's head has the project's name, the names of other projects that sessions in it come from, the channel most of it is in, how many need the person, how many run. Then Needs attention and Working open, then Snoozed and Completed on one line, closed, with their counts, always there. In Working what does not run comes last, behind "Show 12 not running".
- **A row is names only:** mark, name, the Mac where it is not this one, questions waiting, unread messages, subagents running, age. *The owner: "remove the in-between sentences … I'll need it only when I hover."* Hovering shows, after the usual delay, state (what it waits for, in words: subagents, a background command, a monitor), what it works on, doing, next, Mac, team, channel.
- A team is a bordered row, the lead's, with its size, its own unread count and "+11" for its members'. Opened, its members stand in it.
- At a block's foot a field starts a session in that project, through the existing new-session path; what is typed is its first message.
- **Nothing reorders by itself.** Blocks stand where the person put them. A project new to the page comes at the end of the shortest column. Projects with nothing at work and nothing waiting are named in one line at the end, each a press away. Rows hold their order while the pointer or keyboard is among them, as the sidebar's do.
- Blocks are dragged by their head, folded by a press on it.

**A session's status, at the side.** A press on a row opens it over the right of the page (`SessionStatus` grown wider): unread messages whole, first; its questions with the full sheet; what it is stopped at, with Allow and Deny where the page may offer them today; **where the work stands**; subagents, team, branch, Mac, channel; a reply field that stays in sight; Open, Snooze, Complete. The arrow keys go from row to row with it open. Text is drawn by the chat's own Markdown, and a file or web link in it does what it does in the chat. Looking at it is not reading it, except that a message whose end has been on screen is read by the Inbox's rule.

**Where the work stands** is what the session last told sminos of itself (doing, made, next, with its age), which nearly every running thread has: shown at once and free. "Write again" (or "Write it") asks Haiku, on a press and never otherwise, over the conversation, and keeps the answer with its time; the newer of the two is shown. It says when it is being written and when it failed. It is a one-shot call of the kind "What changes" makes (`src/main/pulls/account-engine.ts`): no session, no tools, nothing written into the conversation.

**Messages.** Projects at the left with their unread counts, the messages of the chosen one or of all at the right, unread first and whole, as the Inbox draws them, with reply. Leads and sessions in no team first; members' behind one line, "34 more from inside teams", which opens in place. Read state is the Inbox's, unchanged.

**Questions.** At the left the sessions that ask, by project, each with its count and the age of its oldest; at the right the chosen one's whole sheet at `full` density: short titles, numbers, previews, earlier questions, one Send. *Why its own part:* the owner found "question in inbox was a bit different"; the Inbox cut the sheet down (`inline`) and ran several sessions together. Sessions that wait at a permission, a plan or their terminal are in this list too, with the card the app has for each. Keys, with the focus not in a text field: ↑ ↓ choose, ↩ picks, ← → go to the previous and next question and over the end of a sheet to the next session's, ⌘↩ sends; after a Send the next session's sheet comes. The keys are drawn at the foot. They belong to the sheet's component, so a session's own sheet has them too.

**Tasks.** A column a project, in it the tasks under the name of the session that asked, blocking first. A press opens the task's whole card as a popup, with everything the board's card has; Esc, a press outside or Done closes it. *The owner: "opening task should be popup window not persistent main panel."* Nothing the board can do is lost: closed and deferred tasks, search and filters, attachments, links, other Macs' tasks and what their copies say of themselves.

### Acts [binding]

Snooze, Complete, Archive, their keys (⌃S, ⌃X, ⌃X again), Undo and refusals are the sidebar's, on rows, in the status and by dropping a row on a place's heading. Right-click has them, and: move to a team or project, take out of the team, complete the whole team (one act, one Undo), and Channels, a list of channels with those it is in ticked, to join and leave.

**Dragging a session changes where it stands, and its channel** (the owner chose this over changing only the view):

| dropped | it stands | channels |
|---|---|---|
| on a team | in that team, in the lead's block | joins those the lead is in; leaves those of the old team's lead that the new lead is not in |
| on a block, outside a team | on its own in that block | leaves those it shared with the lead of the team it came from |
| from no team to another block | on its own there | none changes |

- A line at the bottom says what happened ("river-audit is in paper-audit's team and joined #atlas-quality"), with Undo, which takes back both. *Why say it:* a channel's members get its broadcasts, so the person must see that others are told.
- The channel act is sminos's own door (`channels`, `src/services/channels/service.ts`; lines and verdicts in `src/shared/fleet/acts.ts`), with a key kept across a retry so it is applied once. What sminos refuses or has only passed on ("pending", another Mac's session) is said in its words, and never shown as done; the place is kept either way. MAWS never writes sminos's files.
- A session MAWS runs is no sminos thread and can be in no channel: only its place changes, and the line says so. A drop that would make a cycle is refused.
- Where a session was put by hand is kept on this machine by the session, follows its hand-offs, is dropped when it is archived, and changes nothing on another machine. It never touches the project, the folder or `spawnerSession`.

### What it retires [binding]

- **The Overview**, its button, layer and shortcut; the shortcut opens Fleet. What only it could do (a request answered from its card) is in the status.
- **The Projects page's list of a project's sessions.** Projects keeps adding, removing, pruning and its cards; a card, and everything that opened a project's list, opens Fleet with that block alone at full width, with a way back to all blocks. What `ProjectList` does that the block does not (its new-session field, its folds) is the block's.
- **The Inbox** as a page and its "All" list. What led to it leads to the part and the item: a message, a sheet, a task's card.

### Contracts [binding]

- **Stored layouts.** An older build that meets this one's stored page must open as it does for a page it does not know, never fail; this build opens a stored Inbox, project's list or Tasks page, chosen or as a tab, at the right part. `taskBoard` stays the stored form of a task's address, which notices, transcripts and other builds hold.
- **The wire.** Teams, channels and sminos's words of a session reach the window as one machine snapshot and an event, from the listing the spine already keeps (`src/services/peers/service.ts`, whose `RawRow` has every field) and `channel show`; a minor above master's at merge, with grades as `peers.*` and `messages.*` have. No new poll of sminos: a read that is already made is reused, and a channel is read again only when the listing says its members changed or an act was made. sminos's words of a session (`charge`, `summary`) go to a window only for sessions that window may see.
- **Idle cost.** Sessions here write all the time: a streaming session draws neither the page nor the sidebar again, and the rig (`e2e/idle-cpu.rig.ts`) shows no more than master's.
- **Other Macs.** Their sessions are listed with state, team, channel, questions and tasks as far as the app has them today. Their messages are not here yet (each Mac keeps its own); the status says so instead of "nothing new". When the `inbox` kind of `2026-12-27-hosted-messages-design.md` is on, its read state is one with this; nothing here is to stand in its way.

### Not in it

Setting a channel's lead, machines pinned to a channel, making a channel, retiring a thread; searching inside messages; the hosted site and the phone; which notices are posted; any change to sminos.

### Notes [advisory]

- Most of a block exists: `projects/ProjectList.tsx` has sections, folds, keys, held order, drop targets, "stay" and the status beside it; the drawing is that, several to a page and names only. Prefer making one block component from it and deleting the list over building beside it.
- `person.words` (`src/shared/triage/facts.ts`) holds each word to the person since their last prompt, so an unread count a session needs no new read.
- The team is best computed beside `places.ts`, over its one map, so that a row costs a lookup. The rule needs a lead's place by its own facts first and members' after; do it in that order and there is no circle.
- `SessionSheet` has the densities; Questions is `KeptSheet` at `full` with a list, and the browser page (`apps/sheet-page`) is the look the owner knows. Its keys must not fight the text field, IME composition, or a preview's frame.
- Forty rows in a team opened inside a column: the column scrolls with the page, no scroller in a scroller.
- The page's bar replaces the tab's title bar in the drawing; on the page it goes where the other pages have theirs.
- Dragging blocks and rows are two drags on one surface: tell them apart by what was picked up, not by where it is.

## Acceptance & Verification

On a seeded profile with a lead, its team of eight (one with a question, two with unread messages, one stopped, one whose own spawn is in the team), a second team in the same channel, sessions in no team, a session of another project spawned by the lead, a snoozed lead with a member that has a message, and a session MAWS runs:

1. The sidebar and Fleet agree on every place and count. The two members with messages are in Working, counted on the lead's line; the one with the question is under Needs attention with its lead's name; the snoozed lead's member stands for itself under Needs attention. A member the person prompted comes up when it answers. With lineage unreadable, all is as on master.
2. The page looks as the drawing at 1440 and 1100 px, as a tab, and at 380 px, light and dark, with the drawing's counts of columns and nothing cut in a way that hides a waiting mark.
3. Dropping a session on a team, out of it, between two teams of one channel and into another block gives the table's outcome, against a stand-in door that records its lines; Undo restores both; a refusal and a pending answer read as such; a second press sends the same key.
4. ⌃X, ⌃S, Undo, right-click and a drop on Completed act as in the sidebar. A whole team is completed and taken back in one act.
5. The status shows unread messages whole, answers a question and a permission, sends a reply, goes from row to row with the arrows; a look marks nothing read but messages seen to their end. "Write again" makes one Haiku call per press and shows its failure (against a stand-in; no live call).
6. Questions is worked through by keys alone over two sessions' sheets, a draft in it is on the session's own sheet, and typing in the answer field moves nothing.
7. A task opens as a popup from its card, a notice and a transcript's link, and everything the board's own scenes check still holds.
8. Layouts stored by master with the Inbox, a project's list and Tasks, as pages and tabs, open at the right part; master's reader opens this build's stored page without failing.
9. With the page open beside twenty streaming sessions its idle cost is within the noise of master's Inbox.
10. The sidebar is folded on opening Fleet and is as it was on leaving, also after a restart from Fleet.

**Verification call:** one architectural read of this document, and `doperpowers:review-code` at **high** on the finished branch, whose brief walks two things: every way a waiting session could be out of sight, and every channel line sent. Gates and pictures run on the mini or CI, never on this Mac. Tests keep to the repository's rule: a case that alone catches a realistic defect, no snapshots, no wording checks.
