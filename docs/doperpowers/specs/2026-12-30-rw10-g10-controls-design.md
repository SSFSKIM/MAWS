# The app session's further controls (2026-12-30)

> **Parent:** [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), child G10. Uses X4, X5, X10; adds none. Read at master `5d14a04ad5`.
> Parts are `direct`: their pull requests cite this path and the part's id. "X" is the session's machine, "here" the person's Mac.

## Purpose

A person works from this Mac in a chat that MAWS runs on another machine. What a chat here lets them do, that one lets them do, or the control says truly why not. A control that does something else than it says, or does it on the wrong machine, is worse than a missing one and comes first.

## Acceptance of the whole

From a Mac, over the direct route and the relay, in a session MAWS runs on X:

1. Every row of the table below reads as its last column says, for the session's owner on their own machine, for a member who may only answer requests, and for one who may only read.
2. Each act reaches the session and the launch it was pressed on, once, also when the answer is lost; with that launch gone it does nothing and says so.
3. An older X, and an X whose engine host is still the older one, refuses in words before anything runs. An older app gets nothing it didn't have, and loses only the two things named under "Two rights that were too wide".
4. Nothing a person picks here is handed to X as if it were a thing of X's.

At Recomposition the coordinator picks two rows no part names as its example.

## Design

**Whose right.** [binding — the parent: "Approve never comes to mean manage"] The right is that of the act's effect, never of the card or box it was pressed in.

| Act | Right on X | Starts an engine? |
|---|---|---|
| Tell a running agent something | converse, as the relay through its parent is | never |
| Fast | converse, as `/fast` is. No other flag crosses | at rest as shown (`WAKES_AT_REST`) |
| Reload skills | manage, as Reload plugins is | at rest as shown |
| Implement in a named mode | manage, and the ceiling rule of a mode changed by its chip. Implement alone stays approve | never |
| Clear context and implement | manage, as `/clear` is | never |
| `!` | the machine's `shell` **and** converse on the session, since what it prints goes to the model; Touch ID where a terminal there asks for it | at rest as shown |
| `#` to a file of the project or the session | manage | at rest as shown |
| `#` to the person's own memory on X | manage and `machine-admin`, by what the file is and not by how it is named | the same |
| A further folder | manage, by one of X's owners, picked in X's own folders and held to the rules of adding a project there (in the home, no way around by a link, macOS's protected folders only when opened) | at rest as shown |
| Side thread; fork into a new worktree | X's owners with Touch ID, who may view the source, held to X's ceiling: as Fork is | its own |
| Sign in to a plugin's or a MAWS server | `machine-admin`, as the sign-in to a configured one; the tokens stay on X | never |
| A picture on a question | the right to answer that question | never |
| Fold lines' summaries | view, of the conversation | never |

Every act belongs in one of the lists of `src/shared/sessions/waking.ts`, and is pinned as G2 has it. `!` is one operation: an unknown end stays unknown and it isn't run again by itself. It doesn't wait for a machine that is away. The command's text and folder are shown before it runs, as here, with X named.

**Two rights that were too wide.** [binding — found here, unsafe today; approved 30 December, for older apps too]
- *Clear context and implement* is an answer, so `approve` was enough to clear a conversation. It now takes manage, from any app.
- *The prompt history* (↑) of a session is read with view, and answers with every prompt of the whole folder, those of other people's sessions and of terminals there too, with what was pasted. X's owners keep that. Anyone else gets the prompts of that session.

**Deleting from afar.** [binding — ruled 30 December] For who owns both the session and X. A conversation goes to X's Trash and can be put back; where X has none, the dialog says so. A worktree's removal isn't undone: its dialog says what X reads at that moment (files not committed, commits not pushed, another session or a terminal in it), and X refuses when any of it is different as the press arrives. Neither waits for a machine that is away.

**What is picked where.** [binding — else X acts on something else than the person saw] A question that asks for a file, a folder, a repository or a design system is about X. It offers X's, or a file from here goes as its bytes (X10) and X is told where it lies there, or it offers none and says so. A path, a repository or an id of this Mac never crosses as X's own.

**Older on either side.** Each part has a capability of its own, listed only where X does all of it, its engine host included. Where the host is the older one, the act is refused unrun, with the words for a host that is finishing an update.

**A limit** is said by `disabledWords`, with no "yet" where it will stay so, and says where the thing can be done.

**Weighed.** *Carrying `applyFlagSettings` as it is*, with a rule on its keys, would do Fast, folders and later ones in one offer. It replaces whole lists, so two people adding a folder lose one, and each new key would be a question of rights hidden in an input. Fast alone goes that way; a folder is a command of its own that adds. *Drawing another machine's mods here* would run its code in this app or let it answer for this window. *Switching the route from here* is five steps with a stop in the middle; a link cut there leaves the session stopped. It needs to be one act of X, and few sessions need it.

## Every row

`#` is the survey's row (`~/.local/share/rw-fixes/rw10/acting-in-a-session.tsv`); "+" is a control it missed. Rows that hold no control of an app session (48, 49, 51) are left out.

| # | Control | State |
|---|---|---|
| 1 | Find what asks, unopened | done: G1, G3 |
| 2, 3, 5, 18 | Send, steer, Stop, answers, a stale press | done: RW6, RW8, G2 |
| 4 | Resume | done: a send wakes, "Resume & send" (G2). No Resume of its own in the menu: the send is it |
| 6, 7, 8 | Drafts; a message that waits; the queue | done: RW5, RW6, G2. Only plain text waits for a machine that is away |
| 9 | Pictures, PDFs, files | done: up to 32 MB each |
| 10, 11, 12, 32 | Large pictures, results, a job's output and Stop, large saves | done: G6 |
| 13 | `@`, branch | done. A list that can't be read is empty without a word: **P5** |
| 14 | ↑ after a prompt sent from here | **P5**: kept in X's history, and the narrower read above |
| 15 | Dictation | done: it runs here |
| 16 | Fast | **P1** |
| 16 | Route switch in Session info | limit: "The route is switched on X: the session starts again for it" |
| 17 | Permission mode, rules | done |
| 19 | A plan's other modes; Clear and implement | **P1** |
| 20 | Skip, dialogs, forms | done. + *Help* and *Open* of an address on X's own localhost opens this Mac's: **P5**, through the forward |
| 21 | A MAWS question; an agent's pane | answers done. + its files, repository and design system were this Mac's: closed with words. Only conversations from before 24 December are asked that way, so X's own aren't built. A pane an agent opens isn't shown here: left, with #435 |
| 22 | A question sheet over the live link: pasted picture, pictures in its text, recordings | **P3** (#903). + Previous questions: limit by the sheet's own ruling, silent today: "Earlier questions are shown on X" |
| 23 | Another machine's tasks: a file on an answer; Done on the card in the chat | **P3**, as far as X's sminos takes files; else the limit says so |
| 24 | Slash commands | done |
| 25 | `!` | **P2** |
| 25 | `#`, + *Add a note* in `/memory` | **P2** |
| 25 | Add directory… | **P2** |
| 25 | Change the working directory | no control here either |
| 26, 27 | Compact, rewind, edit, rename, pin, archive | done: G2, UX wave |
| 28 | Fork into a new worktree | **P6** |
| 29 | Delete conversation…, Remove worktree… | **P6** |
| 29 | Stop a session that is re-attaching | limit: "It ends by itself, or on X" in the words it has |
| 30, 31, 34, 35, 36, 37 | New chat, export, review, source control, terminal, preview | done: RW9, UX wave. New chat's further folders, tools and worktree on X are RW9's and RW11's |
| 33 | A link to a file outside the session's folders | deferred by the parent. Opening in X's Finder: limit, "on X, not on this Mac" |
| 38 | The agent's browser on Linux | limit, said today |
| 39 | Tasks, agents, workflows | done: G6 |
| 40 | Write to an agent itself | **P1** (#862) |
| 41 | Side threads, *Continue as a side thread*, a comment beside the chat; the picture in the comment form | **P4** (#686) |
| 42 | Artifacts | done |
| 43 | Send to Drive or Notion for the first time; Spaces | X's setup: G11 |
| 44 | Sign in to a plugin's or MAWS's own server | **P5** |
| 45 | Reload skills | **P1**. Which plugins and skills are installed: G11 |
| 46 | Fold lines' summaries | **P5** (#709) |
| 46 | What X's mods draw and ask in the app; a mod on or off for one session | limit: "Mods draw in X's own windows". The switch goes with the plugins: G11 |
| 47 | Session info, usage | done. + "Routing account" is this Mac's: **P5** names X's or leaves it out |
| 50 | Older X, not your right | done, one place for the words |
| + | *Files and folders…* in the "+" menu refuses what a drag takes | **P5**: it takes files; a folder says to use Add directory… |
| + | *Reveal* in `/memory`, `/config`; MAWS settings from there | **P5**: greyed with the words of row 33; the settings are said to be this Mac's |
| + | *Keep running* of a session at rest; a project's bulk Archive | silent or excluded in words; left as it is |
| + | *Present* a deck; *Tell the session about changes* on a pull request; the agent's browser toolbar | left, each logged with its reason |

## Parts

All `direct`, all required. Each stands alone on master and carries its own offers, words, pictures and scene.

**P1 · A running session's acts.** Rows 16, 19, 40, 45. A Linux release carries the `maws-tell` mod. *Acceptance:* a running and a finished agent get the words themselves, in plan mode and on an older engine through the parent, as here; a plan is implemented in each mode the card names; a member who may only approve sees neither the modes nor Clear and is refused by X if an older app sends them. `high`.

**P2 · `!`, `#` and further folders.** Row 25. *Acceptance:* output comes back into the conversation as here; an answer lost on the way never runs a command twice; a member with converse and no shell reads why; a note to the person's own memory can't be had by naming its path; a folder outside the home, behind a link or protected is refused, and two added at once are both there. `high`.

**P3 · Pictures and files on questions.** Rows 22, 23. The pickers of row 21 are closed ahead of it, in a pull request of their own. *Acceptance:* a picture pasted into an answer over the live link is there when X's agent reads it, once, and stays with the draft when the link goes; a file on another machine's task arrives whole or the card says it didn't. `medium`, `high` for the upload.

**P4 · Side threads.** Row 41, under the four bounds ruled in #686 (the pane is a surface that holds a session, by the tab's own path, and lets go). *Acceptance:* a comment and a promoted `/btw` open a thread on X beside the chat; closing, switching and a cut link leave no hold behind; the same thread in a tab and the pane is held once; no path of this Mac's crosses, and the form says what becomes of a picture before the send. `high`. *As built:* a comment's pictures go as their bytes in the one act that opens the thread (`rl2.side-threads`). As files sent ahead they would stay in X's checkout and ask for `manage`, which opening the thread doesn't. Pictures too large to go together are refused before anything goes, and the comment stays in the form.

**P5 · What is said and read.** Rows 13, 14, 20, 44, 46, 47 and the "+" rows. *Acceptance:* by row. Consent for a sign-in comes to this Mac's browser and ends on X, also when cancelled. `medium`, `high` for the history's right.

**P6 · Worktrees and deletion.** Rows 28, 29. Fork into a new worktree as here, names checked on X; and Delete conversation… and Remove worktree…, last and each in a pull request or commit of its own, so that the owner can take the choice back. *Acceptance:* a trashed conversation can be put back on X; a worktree changed between the dialog and the press stays. `high`.

**Order.** P1, then P2, P3 and P5 beside each other; P4 and P6 after P1, whose acts they build on. Deletion is last. P1 and P5 share `lane-b.ts` and the word list; whoever lands second merges.

## Out of scope

X's own setup (G11). Terminal sessions (G8, G9). Mobile and web. Another machine's mods in this app. The route switch, an agent's pane, `files.follow`: each may come back as a ticket of its own.

## Tracking

> **Approved baseline commit:** `8ba3ffe34f`, on master `5d14a04ad5`

| Part | Base SHA | PR | Status |
|---|---|---|---|
| the pickers of row 21 | `5d14a04ad5` | #1447 | landed |
| P1 | `d206ec4b3f` | #1456 | landed |
| P2 | P1 at `916ae6b289` | #1455 (`!`, `#`), #1457 (further folders) | landed |
| P3 | `fdb470f520`, `ed51dcedbd` | #1452 (question sheets), #1454 (tasks) | landed |
| P4 | `ca34a29725` | #1462 | landed |
| P5 | `ed51dcedbd`, P1 at `916ae6b289` | #1453 (words), #1450 (prompt history), #1451 (fold lines, sign-in) | landed |
| P6 | P1 at `916ae6b289` | #1458 (fork), #1460 (delete a conversation), #1461 (remove a worktree) | landed |
| the handshake, found by P6 | `f0351af9c4` | #1464 | landed |

The scenes are `rw.controls.ts`, `rw.composer.ts`, `rw.reads.ts`, `rw.worktrees.ts` and `rw.side.ts` in `e2e/` (`playwright test -c e2e/rw.config.ts -g G10`), and the task case and the question sheet's in `e2e/remote.spec.ts` (`MAWS_REMOTE_E2E=1`, `-g 'C6\.2|RW10 G10'`). Each plays from one app to another machine's `mawsd`, direct and over the relay; the task case plays on one route only.

## Outcomes & Retrospective

What came out otherwise than planned:

- **The handshake had room for 64 capability names**, and one more cut the whole connection, for apps already out too. Later names travel in a field of their own (`src/endpoint/capabilities.ts`, whose test fails if the first list grows).
- **Remove worktree refuses more than its dialog lists.** Git removes a clean worktree in the middle of a rebase or a bisect without `--force`, and the remaining steps with it; commits on no branch would be left to its garbage collection. X refuses both, at the preview and at the press. The branch and the sessions' records stay: what a removal here offers for those isn't offered from afar.
- **A few milliseconds lie between X's last check and Git's removal**, in which a file could still change. Moving the folder aside first would close them, but it moves the folder under whatever has it open. Left.
- **Delete conversation** names no "Put Back": what went to X's Trash is moved back by hand, and the dialog says so.
- **Recordings and a sheet's earlier questions** stay on X, and the card says so (row 22).
- **`side.sendToMain`** stays unavailable for another machine: no window calls it.

Not checked: the scenes ran on Linux, with test profiles, a scripted engine and a stand-in sminos, and not on a Mac. No real provider's sign-in was made. A side thread that X can't start, and pictures past a comment's size limit, are covered by unit tests only.

Left as tickets: the desk web app's fold lines (#709), and an agent's pane from another machine (#435).
