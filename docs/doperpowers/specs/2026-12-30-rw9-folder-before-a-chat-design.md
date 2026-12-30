# A folder before a chat (2026-12-30)

> **Parent:** [One workstation across machines](2026-12-20-remote-workstation-design.md), child RW9. Owns contract X7; uses X1 and X3 to X6.
> Children dispatch by grain. Their commit of this document goes into the Tracking Map (`Base SHA`) at dispatch, and their pull requests cite this path and their id.

## Purpose

A person picks another of their machines and a folder on it, and works there at once: its files, Git, a terminal and the pages it serves, as they would on this Mac. No chat has to exist first. When they want one, they write the first message and everything they opened stays beside it.

## What the owner decided (30 December 2026)

- **[binding — taste, the owner's]** A folder lives in **a chat that hasn't been started yet.** Choosing a machine and a folder in New chat opens the folder; "Open folder" elsewhere leads to the same place. Its row stays in the sidebar, named after the folder, until the chat is sent or discarded. There is no separate list of folders and no new kind of place.
- **[binding — scope, the owner's]** For a folder with no chat, **"browser interaction" means that pages served on the other machine open in the browser on the Mac in use.** The live browser that runs on the other machine stays a part of a chat. It may come later.
- From the parent, still binding: your own machines only, no new way to share a folder, no fake session, and no new listener or access regime.

## Parent-Level Acceptance

On two machines, a Mac and a Linux host, over the direct route and the relay, with no chat in the folder:

1. New chat, that machine, that folder: the files are there. Open one, edit, save. Look at the diff. Run a command, a commit included, and see it in the log. Start a server and see its page. No session was made on the host for any of this.
2. Quit MAWS and start it again, or let the machine go away and come back. The row is there, and pressing it brings back the folder with what was open. What can't come back (a process that ended, an edit after a quit) is said, not left out.
3. Send the first message. The chat runs in exactly that folder, a linked worktree or a folder that is no project included. The open files, an unsaved edit, the terminal with its running command and the page stay where they were.
4. While the folder is open, put another checkout with the same path and the same bytes in its place. No save, keystroke or first message lands there. The person is told, and chooses.
5. Someone who isn't an owner of the machine can't open a folder on it, whatever sessions on it are shared with them.
6. No tool is slower here than the same tool in a session on that machine, on the same route, and a large transfer beside it changes that no more than it does there (X6).

At Recomposition the coordinator draws at least two paths no child was given.

## Grounding Baseline

Read on `40251e4257`; nothing measured yet.

- **On this Mac Files and the Git tools work already.** A chat not started yet has a setup intent, and the files service reads its folder from that (`src/services/files/allowlist.ts`). A terminal there had no directory of its own to start in (found by Recomposition, given by F8). It has a space and a row (`src/renderer/src/sidebar/drafts.ts`).
- **For another machine it doesn't.** The choice of machine and folder is only in the window's memory (`src/renderer/src/sessions/remote-spawn.ts`, `SpawnTarget`). Every remote file and Git call must name a session the host knows (`src/endpoint/offers.ts`). So the tools beside such a chat are empty.
- **On Send the space is already handed to the new session** (`useLayout.handOver`), the tabs with it.
- Terminals, port forwards, the folder browser, Add project and a spawn need the machine, not a session. A terminal is adopted by a pair of session id and tab label that the host doesn't check against a session.
- The host tells one folder from its replacement by device, inode and birth time (`src/services/index/anchor.ts`), and an unbroken enrollment by a word (`src/endpoint/standing.ts`, `Enrollments`). No file or Git call uses either yet.

## Design

**One thing in the app, one thing on the host.** In the app it is the chat not started yet, with its space, its row and its draft. On the host it is a **folder binding**: a statement that this member may work in this folder, and a check, at every effect, that it is still this folder. The binding isn't a session. It is in no roster, starts no engine, and nobody else sees it. The app never invents a session id to get a host to answer.

**X7, the binding.** [binding — every tool below and RW10 and RW11 build on it]

- *What it names:* the machine and its enrollment, the folder's canonical path, the folder itself (device, inode, birth time where the system has one), and, in a repository, which checkout it is. The host makes it when the folder is opened. The app keeps it and shows it back; it is opaque to the app.
- *It is evidence, not a permission.* Each call checks the member, the machine's policy and the folder again. A binding that outlives the host's memory, a restart included, is judged from those facts, never from "I handed this out once".
- *When it stops holding:* another folder at that path, a new enrollment, a member who is no owner any more. The host then refuses with which of these it was. A folder that can't be read just now (an unmounted disk, a protected folder) is "can't tell", not "replaced" and not "gone". So is one that only device and inode speak for after the host was down, since an inode is used again: without a birth time on both sides the person confirms the folder once more, and nothing is written until then.
- *An effect acts on the thing that was checked.* Checking a path and then using the path again leaves a gap in which the folder can be swapped. A write, a Git command, a terminal's start and a chat's start act on the folder they compared, or refuse. (Advisory: a process that enters the folder first, compares where it stands, and only then starts Git or the shell has no such gap, since a working directory follows the folder and not its name. A linked worktree also points to a Git directory elsewhere, which belongs to the comparison.) Where a system leaves a gap all the same, the child measures it and says what could land where.
- *A version beside the identity.* A read that a later act depends on carries what it showed, a file's content above all. The act names it, and the host refuses when that has changed.
- *Who:* the members who own the machine. For a machine the organization owns, nobody yet: being an administrator isn't ownership here. The machine's own policy, read-only included, still applies, and so does each act's confirmation as it stands today.
- *Which folders:* what the machine's folder browser offers today: folders under the account's home, with macOS's protected ones asked for, and no link that leads out. Also a location of a project registered on that machine, wherever it is, by its own path. What a remote session's tools may not reach stays out of reach: the home folder and what holds it, MAWS's own folder, the folders of chats with no project, and a repository whose top is one of these, also when a folder below it was chosen (`src/shared/machine/machine-home.ts`). Such a place can still start a terminal and a chat. The app says so when it is chosen, not when a tool fails.
- *Opening registers nothing.* A registered project shows in lists others can read, so it stays an act of its own. Before the first message nothing of the folder is in any list. After it, others see what they would see of a chat started in that folder today, and the binding adds nothing: no location published, no folder opened to other people's spawns that such a chat wouldn't have opened.
- *Old peers:* the host says it can do this (a capability); the app offers it by that, never by a version number. With an older host the tools say what is missing and that starting a chat makes them work, as today. New commands beside the old ones, no required field of an old one loosened.

**A folder and a session side by side.** One checkout may be open in a session and in a folder at once. Watches are shared by the real folder, and each reader sees only what it may. A file open in both is one document only while it is proven to be the same file in the same checkout; today machine and path are enough, which would let an edit made before a replacement be saved into what replaced it. An unsaved edit keeps the content and the checkout it was begun on, whoever shows it next. Neither closes the other.

**Coming and going.** What is kept across a restart is where the person was: the machine, the folder's binding, the tabs. File content, diffs, terminal output and unsaved edits are not (the parent's ruling). While the machine is away the place stays drawn, marked as not current, and nothing can be saved or sent into it. Coming back checks the binding first, then the folders on screen, then their files. Never a silent switch to this Mac: a missing machine is never read as "here".

**Terminal keys.** What was typed into a terminal that isn't answering is sent once at most, and only to the same running process. RW7 built this for sessions; it holds here unchanged. A running terminal stands under the machine's terminal right, as every terminal there does, and not under the folder's: it can go anywhere on that machine, so a folder's rights would promise a limit it doesn't have. The folder is checked when it starts. When the terminal right ends, so does the terminal's connection, as today.

**Starting the chat.** The first message goes through the spawn that exists today, with the binding in place of a project lookup, so a linked worktree or a plain folder starts exactly where it was opened. Trust and confirmation stay as they are. Two things are asked and each has its own answer: that a chat started, and that the first message, with its attachments, reached it. Today's spawn answers before the second is known. Both are written down before they are sent (X5), so that after a lost answer or a restart the same chat is found and the same message is asked about, never sent twice or dropped. Until both are known the text is kept and the folder stays open; a text changed meanwhile isn't sent by itself. When the chat is there, the tools pass to the session's own rights, and what was open stays: the terminal's process, the page, the unsaved edit.

**What was weighed.** *A folder as a place of its own* (a list in the sidebar, several chats beside it) keeps a folder open for days, but it is a second concept for what an unstarted chat already is on this Mac; the owner chose against it. *A hidden session per folder* would make every tool work at once, but it breaks the parent's rule, shows up in rosters, and gives a folder the sharing a session has. *Letting the tools run on the machine's terminal right* is too wide: people without ownership can hold it.

## Children

### F1 · The folder opens — spec

- **Purpose.** Make X7 real on the host and prove it with the first tool: choosing a machine and folder in New chat shows its files.
- **Acceptance.** On a Mac and a Linux host, with no session there: the tree lists, a folder's change on the host shows, a text file and a picture open. A folder that is no project and a linked worktree work. A replacement at the same path (same bytes, same Git remote), a new enrollment, a lost ownership and an unmounted disk are each told apart, before and after a restart of the host's MAWS, and a replacement between the check and the act is caught for a file, a Git command and a new terminal. A non-owner with a shared session, a grant or an administrator's role gets nothing, and learns no more than that. An older host gets today's behavior. The first view of the tree and of a file is no slower than in a session on that machine.
- **Delivers for the others.** The contract with worked examples in the permanent protocol document, the host's one check that every later call goes through, the app's one way to say "this folder on that machine", and the feed that tells what changed in it, the versions a later act names, and the start of a process inside the checked folder, which F4 to F6 use.
- **Edges.** Blocked by: —. Blocks: F2 to F6. **Contracts:** owns X7; X3, X4, X6. **Required.**

### F2 · Coming back to it — direct

- **Purpose.** The place is dependable: it can be left, found and returned to.
- **Acceptance.** The row is named after the folder and its machine, and sits under its project where it has one. It is there after a restart with the same tabs. "Open folder" is on a project's locations and wherever the app names a folder on one of your machines, for this Mac too; opening a folder that is open already goes to it. The place says in words, light and dark, when the machine is away, the folder was moved, replaced or can't be read, and offers what helps: wait, choose the new place, discard. Discard says what it would end. A new chat with nothing in it still goes by itself. No state sends anything to this Mac by mistake.
- **Edges.** Blocked by F1. **Contracts:** X3, X4, X7. **Required.** Pictures of every state go to the owner.

### F3 · Edit and save — direct

- **Purpose.** Editing there is as safe as here.
- **Acceptance.** One document per file in one checkout, by X7's rule and not by path. Open, edit, save, over a cut link and with the file changed on the host meanwhile: the person's text is never lost while MAWS runs, and nobody else's is overwritten unseen. A save whose answer was lost is asked about, not repeated. A save cut off in the middle doesn't leave half a file. A write by another program between the check and the save is found, or the remaining gap is measured and said. Pages, PDFs and media of one file show one version of it. Closing with unsaved text asks.
- **Edges.** Blocked by F1. **Contracts:** X5, X7. **Required.** Its mends to saving hold for sessions as well.

### F4 · Git and review — direct

- **Purpose.** See what changed there without a chat.
- **Acceptance.** Status, branches, log, and the diffs of the working tree, the index, a commit and a branch, each of the checkout shown, in the Source control page and the review tool. **It is read only,** as that page is on this Mac by the owner's ruling (charter, 2026-11-13): a commit is made in the terminal there or by the chat. It shows by itself once made, on a slow route too. A folder inside a repository says that Git speaks for the whole repository. What only a chat has, the changes of one turn, isn't offered. In a folder nobody has trusted on that machine, reading runs nothing of the repository's own. A replaced checkout is said, never read as the old one.
- **Edges.** Blocked by F1. **Contracts:** X7. **Required.**

### F5 · Terminal, ports and pages — direct

- **Purpose.** Run things there and see them.
- **Acceptance.** A terminal opens in the folder and outlives a cut link, a hidden tab, and a restart of MAWS on either side, with its output, on the terms a session's terminal has; when it can't, it says so. The unstarted chat finds its own terminals again. Keys reach only the process they were typed for, once. A port served there opens in the browser on this Mac from the terminal's link and by hand, comes back after a drop, and never shows this Mac's own port instead. Two folders' servers on the same port don't mix up. A key's echo beside a large transfer is within X6's bound.
- **Edges.** Blocked by F1. **Contracts:** X6, X7. **Required.**

### F6 · Start the chat there — direct

- **Purpose.** The step from a folder to a chat loses nothing.
- **Acceptance.** The first message starts one chat in exactly the opened folder, on both kinds of host, with trust and confirmation as today. What was open beside it is still open and still working, an unsaved edit and a running command included. Refused, lost, asked again, or with the folder replaced in between: at most one chat, never elsewhere, text and tools kept. Attachments go too. The new session's tools then follow the session's rights.
The app is closed, and the host restarted, between the chat's start and its first message; the chat's own history then holds that message once. An unsaved edit handed over saves into the folder it was begun in, also with the same path on this Mac and another session open on the file. Someone else on that machine sees no more than of a chat started there today.
- **Edges.** Blocked by F1; ends after F3 and F5, whose edits and terminals it hands over. **Contracts:** X5, X7. **Required.**

### F7 · One proof of it all — direct

- **Purpose.** Find what falls between the parts.
- **Acceptance.** Parent-Level Acceptance as one repeatable journey on hosted machines, both routes, with faults, an old peer and a large transfer beside it, and each tool timed against itself in a session. What it finds is mended.
- **Edges.** Blocked by F2 to F6. **Contracts:** X1, X3 to X7. **Required.**

### F8 to F10 · What Recomposition found — direct

F1 to F7 landed; three journeys no part was given and one review of the whole unit then found what lies between them. F8 blocks nothing and comes on top of F9's terminal change.

- **F8 · A terminal in a chat not started on this Mac.** It opens in the chat's folder by F5's rules, and goes on in the chat once it has started; from then on the chat's own settled rules win.
- **F9 · What is open keeps its machine and its folder.** After Send, after a move, and after a restart: a terminal beside a chat on another machine says whose it is, and a new one there starts in that chat's folder; a page left open is not asked for again from a machine that has since become another; a page of this Mac stays this Mac's; a file tab with unsaved text is never re-pointed; and a start whose chat turns out not to exist leaves the place as it was.
- **F10 · Starting there, once and whole.** Nothing pressed while a start is still open makes a second chat. The recovered first message has all its files or says which it lacks. Someone with a right to start in a known project, and not the machine's owner, can still do so. The trust question can be answered for a registered location outside home. Another member who signs in here sees nothing of the previous one's folders or drafts.
- **Contracts:** X5, X7. **Required.**

## Ordering

F1 first and alone: a tool built on a guess of X7 would have to be built again. Then F2, F3, F4 and F5 side by side; they meet only in F1's seams, and F2 owns the place around the tools. F6 may start with them and ends after F3 and F5. Hosted Macs are scarce, so two or three run at a time. RW11 may use X7 once F1 has landed; its page of a machine opens folders through F2's entry, not its own.

## Verification

This document gets one architectural review. F1 gets a spec of its own and a review of the whole branch at `high`, since rights and identity are decided there; the others at `medium`, `high` where they change what is written or started. Everything runs on hosted machines with test profiles. Nothing here needs the owner's two Macs; if a check there would tell more, it is asked for first.

## Risks & Mitigations

- **An act that succeeds in the wrong checkout.** Path, project, bytes and even the machine can all match after a replacement. F1 proves the check at the effect first, with a linked worktree of identical bytes.
- **"No session" read as "this Mac".** Much of the app takes a missing session as local. F1 gives the one way to name a target, in which a machine is never optional.
- **Two ways to the same tool.** If a tool learns "folder" beside "session" everywhere, every later change is made twice. The target is resolved once, at the seam; below it a tool knows a checkout and its rights.
- **Lists others can read.** A folder's path must reach no roster, project list, hub record or log that another member reads.

## Deferred / Out of Scope

- **Deferred:** the live browser on the other machine without a chat; folders on machines the organization owns; any folder outside home that isn't a registered location; several chats beside one folder's place.
- **Out of scope:** staging, committing and pushing by buttons (the owner's ruling of 2026-11-13 stands); sharing a folder; keeping file edits across a quit; mobile and web.

## Tracking Map

| Child | Grain | Base SHA | Artifact / PR | Status | Notes |
|---|---|---|---|---|---|
| F1 | spec | `5ac96d8b8c` | [spec](2026-12-30-rw9-f1-binding-design.md), #1375 | landed | [Report](2026-12-30-rw9-f1-report.md). A file read is 4 to 5 ms slower than in a session. No Linux host was played end to end yet: F7's |
| F2 | direct | `5ac96d8b8c` | #1383 | landed | [Report](2026-12-30-rw9-f2-report.md). F5 joins `registerPlaceWork`, so that a discard says what still runs in a terminal. Both machines of its scene were one hosted Mac |
| F3 | direct | `5ac96d8b8c` | #1381 | landed | A save is whole or not at all, and goes at once or not at all. About 6 ms slower than before; text over 3 to 4 MB can't be saved to another machine, in a session neither. No Linux host, older host or older app in a live pair: F7's |
| F4 | direct | `5ac96d8b8c` | #1386 | landed | [Report](2026-12-30-rw9-f4-report.md). Reading only since the correction of 30 December. A folder nobody trusted there runs nothing its repository names, in sessions and on this Mac too. No slower than in a session. On Linux the two replacements weren't played end to end |
| F5 | direct | `5ac96d8b8c` | #1380, #1382, #1385, #1388, #1394 | landed | [Report](2026-12-30-rw9-f5-report.md). Terminal, forwarding and the hand-over at Send landed, played end to end on a Linux host. Typed keys while a machine is away: sent only if it is back within 5 s, as a message is, else let go, and the tab says so, in sessions too (#1388). Another machine's pages keep their real address, in storage of that machine's own (#1394); a form that crosses between a site and such a page loses the tab's earlier history |
| F6 | direct | `c95d1d5ab3` | #1389 | landed | [Report](2026-12-30-rw9-f6-report.md). The start answers when the chat is ready; the message is asked about apart. After a quit, or a link gone for over 5 s, it waits in the box. First sign of a press within 40 ms. A file sent with the first message goes by the session's path, as every session's does. No Linux host played in the app, and the engine there was the recorded one: F7's |
| F7 | direct | `155afa0213` | #1420 | landed | [Proof](../ledgers/2026-12-30-rw9-f7-integrated-proof.md), `23efb17558`: nothing in the wrong folder, nothing twice, no text lost, on Mac–Mac, Linux–Linux and Mac–Linux. The first message's files go to the folder the chat was started in since #1406 |
| F8 | direct | `24dadee4f1` | #1436, #1440 | landed | The three journeys and what they found (`b2cc01c46a`), then the terminal in a chat of this Mac (`2e5a829d32`). A chat in no project says as before that it starts with the first message, since its folder is made at Send. Left: discarded right after a reload, before this Mac's shells are found, such a chat leaves its shell running |
| F9 | direct | `24dadee4f1` | #1432 | landed | `ff4d397183`. 6 of the review's 13 findings. Shipped with, and logged: a subfolder replaced by an identical copy before a session saves a file begun in it |
| F10 | direct | `24dadee4f1` | #1433 | landed | `87a4253fa6`. 5 of the 13. A signed-out Mac keeps its writer's chats in sight and holds Send; another member who signs in sees none of them. Shipped with, and logged: a known project's folder replaced within the second before its start is pressed starts by path, as before RW9 |

## Outcomes & Retrospective

**What stands.** A person picks a machine and a folder in New chat and works there at once: files, Git, a terminal and the pages served there, over the direct route and the relay, with a Mac or a Linux host. No session is made for it. The first message starts one chat in exactly that folder, and everything open beside it goes on.

**Parent-Level Acceptance** is met, each point played: 1 to 4 on two Macs' daemons, on two Linux hosts and from a Mac to a Linux host; 5 and 6 by hand on both routes ([F7's proof](../ledgers/2026-12-30-rw9-f7-integrated-proof.md)). No tool's median is more than 22 ms over the same tool in a session.

**Recomposition ran twice.** The first drew three journeys no part was given (three places of one name on three machines; a folder and a session in one checkout; MAWS replaced on either side with a folder open) and one review of the whole unit. They found 13 faults, and one thing missing: a chat on this Mac had no terminal. All became F8 to F10 or were mended with the journeys (#1436). On master with all of it (`2e5a829d32`) 14 of the 15 scenes of folders passed at once; in the fifteenth the app had lost nothing, and the scene asked too much: a send known not to have gone, which is not kept as a message across a quit, came back into the box with its words and its file, where the scene looked for a message line. It now holds both endings (#1445).

**What the parts had missed** lay mostly between them, and half of it in sessions too: a terminal made shorter while a program wrote stopped following its output for good; an archived tab counted as a file's holder; words were chosen for another cause than the one that held.

**What kept returning** was one mistake: working out where something belongs from a bare path or from the chat's id. It was behind the review's findings on F2, most of F9 and the first review of F8. What ended it is a rule: a tab keeps the machine and the chat it was opened for, and nothing is re-pointed.

**Left, and known:**

- A folder replaced and then put back asks for "Open this one"; a right given back while the chat is in front is noticed on coming back to it.
- A new worktree made at Send, a known project's folder replaced within the second before its start, and a subfolder replaced before a session's save go by path, as before RW9.
- Keys typed into a link that died in silence can arrive up to about 21 s later. A terminal pinned from a chat isn't restored after a restart of the app.
- PDF export from a Linux host saves nothing. `lvh.me` names don't reach another machine's page.
- A save in a session whose worktree is gone names the wrong reason, above a notice that names the right one.
- A signed-out Mac says why Send is held, with no button there to sign in (RW11's H4).
- Not played: a real network between two homes with a folder open, and a window at its normal frame rate on Linux.
