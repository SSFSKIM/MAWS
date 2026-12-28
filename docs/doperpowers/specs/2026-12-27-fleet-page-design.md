# The Fleet page

One page of the app from which the person watches every session and serves the ones that need them. It takes the Inbox's place and the Overview's.

**The owner's words** (their note, and their sheet, 2026-12-27): "I'm guessing this would replace today's inbox too, by integrating them all into Fleet/inbox/task/question page." On the drawing: "Build it", with "the session triage It's just same as the sidebar — Needs attention. Working. Snoozed. Completed."

**The drawing** is `mockups/fleet/fleet.html`: open it in a browser, it can be used. Its names and texts are invented; where it differs from this text, this text holds. It replaces, for the app, FV6 of doperpowers' `docs/doperpowers/specs/2026-11-28-fleet-view-design.md` (whose R40 had dropped it) and builds on `2026-12-22-attention-sidebar-design.md` (places, acts, keys) and `2026-12-25-inbox-design.md` (messages, questions, tasks).

## Purpose

Some hundred and fifty sessions are open over a dozen projects and two Macs, about sixty of them running, and forty of those belong to teams whose lead alone the person talks to. Today the sidebar lists each of them alike, so on an ordinary day one project shows 23 sessions with something unread, of which the person would read seven. What limits how many sessions can work for them is how cheaply they can serve them. After this work they open one page, see on one screen which projects, teams and sessions need them, read and answer beside the list without opening a session, start and put away sessions there, and go through all messages, questions or tasks where they prefer to clear a kind at once.

It must not be dense (two earlier prototypes were refused as "too dense / busy"), move things about by itself, hide something that waits, or need upkeep to stay tidy.

## Progress

- [x] (2026-12-27) Design approved by the owner; this document written.
- [x] (2026-12-27) One architectural review (ten findings, all taken): what a climb to a lead passes, the settled answer, journal counts and marks, whose channels may be changed and what Undo claims, the team's completion, who may see sminos's words, stored layouts.
- [x] (2026-12-28) Teams and channels: the machine's half, the one rule, the sidebar.
- [x] (2026-12-28) The page, its four parts, and what it retires.
- [x] (2026-12-28) Whole-branch review at high: fifteen findings, one dismissed in part, the rest fixed.
- [ ] On master.
- [ ] A staging app, tried by the owner.

## Design

### Words

- **Lead, member, team.** A session started by another session (sminos's `origin.spawnerSession`, followed through hand-offs, `former`) is a **member**. Its **lead** is the last session a climb from it reaches, one spawner at a time, while each is *eligible*: in the same block, in Needs attention or Working by its own facts, and drawn there as a row in that same list (not a script session, another person's, or one whose project is out of the lists). The first spawner that is not ends the climb, so where the top of a team is put away the sessions right under it lead their own. A session that can reach itself is in no team. An ancestor whose hand-off is ambiguous or withheld ends the climb as it does for Peers (`src/shared/peers/derive.ts`). A team has no other source and no upkeep; the person may move a session into or out of one by hand (below), and that holds over the derivation.
- **Block.** One project's part of the page, under the group a session is listed in today (`GroupKey`, `src/renderer/src/triage/places.ts`).
- **Place.** Needs attention, Working, Snoozed (Quiet inside it), Completed: the sidebar's four, from the one rule, and no fifth.

### One rule still decides the place [binding]

`placeOf` stays the only place that decides, and takes one more fact: whether the session is a member.

- **What a member says does not raise it.** Its message leaves it in Working and is counted on its team's line. *The owner chose this over raising it when it asks for something in bold italics, and over raising it always.*
- **What waits still raises it:** a question, a permission, a plan, a blocking task, a standing error, a snooze that ran out. It is then listed on its own under Needs attention with its lead's name, wherever its team is folded.
- **An answer to the person raises it as today.** Where the person prompted the member themselves, the end of the turn they opened is an answer they wait for. The person's facts cannot say this yet: once a turn has ended they hold its answer and a message alike. They gain the time of the newest settled answer (additive, `PERSON_FACTS_VERSION` raised, the provisional rule for Stop hooks kept). A member whose facts do not say is raised.
- **Membership changes one step only:** the last one, where a session would be under Needs attention for something said to the person and nothing else. It does not touch waits, errors, reminders, snooze, Quiet, what an act covers, what reopens a completed session (a completed member that speaks goes to Working, counted on its team's line), notices, or the inactivity archive. Those callers need no lineage, and every one that lists or counts sessions has it.
- **A team never hides anyone.** A lead that is snoozed, completed, quiet or archived leads nobody until it is back. *Why:* a team under a closed heading would be a place where a message is lost. A lead's own place is never decided by its members, and a session with no eligible lead follows the ordinary rule. A member listed on its own stays listed there while its team is open too; it is then drawn in both places and counted once.
- What is not known is not guessed: where lineage cannot be read (no sminos, one too old, a failed read), there are no teams and everything is as today. After one good read, a failed one keeps the last lineage, with who is eligible worked out afresh, and never keeps an edge its reader may no longer see.

The sidebar, the page, a project's block and every count read that one answer. Needs attention's count is the sessions listed there; Working's is every session at work, those folded in teams included.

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

Unread numbers, on a row, a team's line, the parts and the sidebar, are the Messages service's, from its journal, told by session; not the facts' words, which are capped and hold plain answers. An answer that is unread with no message beside it draws a dot and no number. The list is parted into the two before it is paged, so forty members' messages cannot stand before a lead's only one. **"Mark all read" marks what it names:** the messages of the leads and sessions listed; members' only while their line is open. *Why:* the Inbox's marks a whole project up to a time, which would read what the person was only told the number of.

**Questions.** At the left the sessions that ask, by project, each with its count and the age of its oldest; at the right the chosen one's whole sheet at `full` density: short titles, numbers, previews, earlier questions, one Send. *Why its own part:* the owner found "question in inbox was a bit different"; the Inbox cut the sheet down (`inline`) and ran several sessions together. Sessions that wait at a permission, a plan or their terminal are in this list too, with the card the app has for each. Keys, with the focus not in a text field: ↑ ↓ choose, ↩ picks, ← → go to the previous and next question and over the end of a sheet to the next session's, ⌘↩ sends; after a Send the next session's sheet comes. The keys are drawn at the foot. They belong to the sheet's component, so a session's own sheet has them too.

**Tasks.** A column a project, in it the tasks under the name of the session that asked, blocking first. A press opens the task's whole card as a popup, with everything the board's card has; Esc, a press outside or Done closes it. *The owner: "opening task should be popup window not persistent main panel."* Nothing the board can do is lost: closed and deferred tasks, search and filters, attachments, links, other Macs' tasks and what their copies say of themselves.

### Acts [binding]

Snooze, Complete, Archive, their keys (⌃S, ⌃X, ⌃X again), Undo and refusals are the sidebar's, on rows, in the status and by dropping a row on a place's heading. Right-click has them, and: move to a team or project, take out of the team, complete the whole team, and Channels, a list of channels with those it is in ticked, to join and leave.

**Completing a whole team** takes the lead and the members in Working as they stand at the press, and covers what was open then: a member that waits for the person stays, and so does what comes after. It is one write and its Undo another, each all or nothing, and an Undo after a newer act on any of them changes nothing and says so.

**Dragging a session changes where it stands, and its channel** (the owner chose this over changing only the view):

| dropped | it stands | channels |
|---|---|---|
| on a team | in that team, in the lead's block | joins those the lead is in; leaves those of the old team's lead that the new lead is not in |
| on a block, outside a team | on its own in that block | leaves those it shared with the lead of the team it came from |
| from no team to another block | on its own there | none changes |

- A line at the bottom says what happened ("river-audit is in paper-audit's team and joined #atlas-quality"), with Undo. *Why say it:* a channel's members get its broadcasts, so the person must see that others are told.
- **What is sent** is the difference between the channels the session is in at the press and those it is to be in: it never leaves a channel the table does not name, and what it was in already is neither joined nor, by Undo, left. Each change is one line of sminos's own door with its own key, kept across a retry, and each has its own outcome: done, passed on and not yet done, refused, or not known. The line says the least certain of them in sminos's words, and never shows one as done that is not. The place is kept whatever the door says.
- **Undo** puts the place back if nothing newer has changed it, and sends the opposite line, with a new key, for each change known to be done and still standing. It says which channel it could not take back.
- **Whose channels may be changed here:** a session that is this Mac's own thread, proved as the hosted store's presses prove it (`src/endpoint/channel-standing.ts`, `src/endpoint/fleet/press.ts`: the act in the door's set, set 3 or above, the installation it was read from, the exact session shown and never its successor). `channels.act` runs a line and checks none of this. For any other, another Mac's session, one MAWS runs (it is kept out of channels), one whose standing cannot be proved, only its place changes and the line says why. The menu's Channels follows the same.
- A drop that would make a cycle is refused. MAWS never writes sminos's files.
- Where a session was put by hand is kept on this machine by the session, follows its hand-offs, is dropped when it is archived, and changes nothing on another machine. It never touches the project, the folder or `spawnerSession`.

### What it retires [binding]

- **The Overview**, its button, layer and shortcut; the shortcut opens Fleet. What only it could do (a request answered from its card) is in the status.
- **The Projects page's list of a project's sessions.** Projects keeps adding, removing, pruning and its cards; a card, and everything that opened a project's list, opens Fleet with that block alone at full width, with a way back to all blocks. What `ProjectList` does that the block does not (its new-session field, its folds) is the block's.
- **The Inbox** as a page and its "All" list. What led to it leads to the part and the item: a message, a sheet, a task's card.

### Contracts [binding]

- **Stored layouts.** An older build that meets this one's stored page must open as it does for a page it does not know, never fail; this build opens every stored page of master's. `taskBoard` stays the stored form of a task's address, which notices, transcripts and other builds hold: with a task (and its Mac) it opens Tasks at that card. Master stores its Inbox and its board alike as `taskBoard` with no task; a tab that kept which part it showed opens at that part, and everything else, "All" included, at Fleet. A stored project's list (`projects.open`, a tab's own) opens Fleet at that block.
- **The wire, and who may see what.** Main reads the machine's listing and its channels from the spine and gives the window what its person may see, by Peers' projection (`src/main/peers`, `src/shared/peers`): rows, edges, channels, counts, and sminos's words of a session (`charge`, `summary`), each word only where the session that wrote it may be seen, as `src/endpoint/fleet/select.ts` decides it (a seat keeps its predecessor's words). A share withdrawn takes them away at once, from what is kept and from a read under way. "Where the work stands" follows the same. One snapshot and an event; a minor above master's at merge.
- **Reading sminos.** One listing is shared with Peers, on its signals and its bound; no second loop. The teams need it while a window is shown: at start, when a session appears or is handed off, and else no more often than Peers reads it now. Channels are read when the listing says that members changed, after an act, and, while an act is only passed on, now and then until its fate is known or its time is over, since only `channel show` tells it.
- **Idle cost.** Sessions here write all the time: a streaming session draws neither the page nor the sidebar again, and the rig (`e2e/idle-cpu.rig.ts`) shows no more than master's.
- **Other Macs.** Their sessions are listed with state, team, channel, questions and tasks as far as the app has them today. Their messages are not here yet (each Mac keeps its own); the status says so instead of "nothing new". When the `inbox` kind of `2026-12-27-hosted-messages-design.md` is on, its read state is one with this; nothing here is to stand in its way.

### Not in it

Setting a channel's lead, machines pinned to a channel, making a channel, retiring a thread; searching inside messages; the hosted site and the phone; which notices are posted; any change to sminos.

### Notes [advisory]

- Most of a block exists: `projects/ProjectList.tsx` has sections, folds, keys, held order, drop targets, "stay" and the status beside it; the drawing is that, several to a page and names only. Prefer making one block component from it and deleting the list over building beside it.
- The team is best computed beside `places.ts`, over its one map, so that a row costs a lookup. The rule needs a lead's place by its own facts first and members' after; do it in that order and there is no circle.
- `SessionSheet` has the densities; Questions is `KeptSheet` at `full` with a list, and the browser page (`apps/sheet-page`) is the look the owner knows. Its keys must not fight the text field, IME composition, or a preview's frame.
- Forty rows in a team opened inside a column: the column scrolls with the page, no scroller in a scroller.
- The page's bar replaces the tab's title bar in the drawing; on the page it goes where the other pages have theirs.
- Dragging blocks and rows are two drags on one surface: tell them apart by what was picked up, not by where it is.

## Acceptance & Verification

On a seeded profile with a lead, its team of eight (one with a question, two with unread messages, one not running, one whose own spawn is in the team), a second team in the same channel, sessions in no team, a session of another project spawned by the lead, a snoozed lead with a member that has a message, and a session MAWS runs:

1. The sidebar and Fleet agree on every place and count. The two members with messages are in Working, counted on the lead's line; the one with the question is under Needs attention with its lead's name; the snoozed lead's member stands for itself under Needs attention. A member the person prompted comes up when it answers. It comes up too with a message of its own after that answer, and goes back once the answer is read. With the lead put away, the session under it that has a spawn leads that one. Two sessions that name each other as spawner are in no team. With lineage unreadable from the start, all is as on master; after a read that fails, teams stand.
2. The page looks as the drawing at 1440 and 1100 px, as a tab, and at 380 px, light and dark, with the drawing's counts of columns and nothing cut in a way that hides a waiting mark.
3. Dropping a session on a team, out of it, between two teams of one channel and into another block gives the table's outcome, against a stand-in door that records its lines; a channel it was in before is kept by both the drop and its Undo; joined and refused together read as such; a retry after a lost answer sends the same key; a request passed on and then refused is told without any member changing; a session of another Mac changes its place alone. A session handed off between the drawing and the press gets no line.
4. ⌃X, ⌃S, Undo, right-click and a drop on Completed act as in the sidebar. A whole team is completed and taken back; a question that comes at that moment stays up, and after a newer act on one of them Undo changes nothing.
5. The status shows unread messages whole, answers a question and a permission, sends a reply, goes from row to row with the arrows; a look marks nothing read but messages seen to their end. "Write again" makes one Haiku call per press and shows its failure (against a stand-in; no live call).
6. Questions is worked through by keys alone over two sessions' sheets, a draft in it is on the session's own sheet, and typing in the answer field moves nothing.
7. A task opens as a popup from its card, a notice and a transcript's link, and everything the board's own scenes check still holds.
8. Layouts stored by master (the Inbox as page and as tab with a part kept, a project's list, the board with and without a task, another Mac's task) open as the contract says; master's reader opens this build's stored page without failing.
9. With the page open beside twenty streaming sessions its idle cost is within the noise of master's Inbox, and sminos is run no more often than with Peers open on master.
10. With fifty-one unread messages of members and one older of a lead, the lead's is the first drawn, and "Mark all read" with the members' line closed marks that one alone.
11. A session whose words were written by a predecessor the person may not see shows none of them, and a share withdrawn takes its row's words, edges and channels away.
12. The sidebar is folded on opening Fleet and is as it was on leaving, also after a restart from Fleet.

**Verification call:** one architectural read of this document, and `doperpowers:review-code` at **high** on the finished branch, whose brief walks two things: every way a waiting session could be out of sight, and every channel line sent. Gates and pictures run on the mini or CI, never on this Mac. Tests keep to the repository's rule: a case that alone catches a realistic defect, no snapshots, no wording checks.

## Outcomes & Retrospective

(2026-12-28) Built as designed; the report beside this (`2026-12-27-fleet-page-report.md`) has the checks, the runs and each departure. What a later change should know:

- **sminos has no command that lists channels.** The Channels menu offers the ones that sessions the person sees are in. A channel with none of them cannot be joined from here until sminos has one.
- **The listing lags sminos's own acts.** An Undo right after a line was judged by a listing from before the line, and not sent. The door now judges by the listing only for a session and channel it has sent nothing for (`src/services/fleet-door/service.ts`).
- **One rule for whose messages stand on the lead's line** (`inTeam`, `fleet-page/roster.ts`). It was written three times, and a member the person snoozed fell between two of them: counted nowhere. The review found it by walking every way a waiting session could be out of sight, which is worth asking of any later change here.
- **A row's drag carries the engine session it was drawn with**, from the sidebar's rows too. Without it a session that went on in another during the drag would have been judged by its new one.
- **The scenes over a real app found what the unit cases did not**: the stale listing above, and an Esc that closed a hover card in place of the status. A row whose status is open now shows no card.
- **A first try over two Macs' real sessions** (2026-12-28) found places, teams, counts, acts and Undo right, and what no scene of one Mac could show: another Mac's terminal session says what can be sent to it only to a window that watches it, so its status had no reply field; and a task on a Mac whose tasks are not here was counted as a question. What such a try teaches: read what a surface draws of another Mac's session from its first moment, before that Mac has answered.
- **Idle cost** came out as master's Inbox once the folded sidebar's running marks stopped turning out of sight (`Shell.tsx`).
