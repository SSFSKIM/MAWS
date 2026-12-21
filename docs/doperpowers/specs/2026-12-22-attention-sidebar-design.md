# The attention sidebar, triage and the Projects page

Parent: `docs/charter.md` (D-2, §5.1, §5.7; C4, C5, C7; X1, X2) at 5bd248378. Branch `ux-attention`, to be merged into `ux-renewal` (PR #1205). The approved picture is [`mockups/attention-sidebar.html`](../../../mockups/attention-sidebar.html); open it in a browser. Its names and messages are invented.

## Purpose

The owner runs dozens of sessions over many projects. Today's sidebar is ordered by project, so finding what waits for them means reading every project, and the unread mark is on for almost every active session because agents' messages to each other raise it (83 of 94 active sessions in a day, where about 36 had something for the person). After this change the sidebar opens on what needs the person, grouped by project inside each group. Whatever is not for now can be put away in one act: snoozed until a time, or completed. The project remains a second view, and the Projects page becomes a grid that is easy to prune, where each project opens as its own list of sessions.

It must not become a mailbox full of agent chatter, lose a session that waits for the person, or require upkeep to stay short.

## Progress

- [x] (2026-12-22) Owner approved the mockup and the rules below, with two changes: Needs attention rows show the title only, and the app's components shrink slightly.
- [ ] Architectural spec review folded.
- [ ] Triage state, facts and commands.
- [ ] Sidebar, Projects page and project list.
- [ ] Commands in terminal sessions.
- [ ] Whole-branch review; staging app tried by the owner.

## Design

### Words

**Triage** is the place of one session for the person: *Needs attention*, *Working*, *Snoozed* (with *Quiet for 3 days* inside it), *Completed*, or *Archived* (in no list). **Blocked** means an actionable attention item is open for the session (`isActionable`, `src/shared/attention/kinds.ts`): a question, a permission, a plan, an error, a blocking task. **Addressed** means the agent sent the person a message through the to-human tool, or ended a turn that the person's own prompt started. A turn started by another agent, a task notification, a timer or a hook, which ends without a message to the person, addresses nobody.

### One rule decides the place (binding)

A pure function in `src/shared` takes a session's facts, its stored triage and the time, and answers its place. Every surface (both sidebar views, the Projects grid, a project's list) reads that one function, so their counts always agree. In order:

| # | When | Place |
|---|---|---|
| 1 | archived | none |
| 2 | stored `snoozed`, its time has not come, and no block or error is newer than the snooze | Snoozed |
| 3 | stored `completed`, and nothing is newer than the completion: no block, nothing addressed, no prompt of the person's | Completed |
| 4 | blocked | Needs attention |
| 5 | addressed, or a snooze ran out, later than both the person's last look and their last prompt | Needs attention |
| 6 | not pinned, no turn or background work running, and nothing happened for 3 days | Snoozed, under Quiet |
| 7 | otherwise | Working |

- Rule 6 precedes rule 5 when both hold: an unread message three days old goes quiet. Blocked sessions never do. "Happened" counts the session's activity, the person's prompt, a snooze running out, and a wake or reopen by hand; otherwise a session woken by hand would go straight back.
- A block that already stood when the person snoozed is what they chose to see later, so it does not wake the session. A block that opens afterwards does. Finished work does not: it waits for the time the person set.
- A snooze that runs out returns the session to Needs attention even if its last message was read. That reminder is the reason to snooze.
- Reading moves an addressed session to Working once the person **leaves** it, not under their eyes: the session on screen keeps its place until another is shown. The unread mark's own rule (`src/services/index/source.ts`) is not changed.
- Script sessions (the engine's SDK entry points other than MAWS's own, in which the person has never typed a prompt after the first) are left out of the Attention view, and appear in their project's list. A blocked one is shown wherever it is.
- What is not known is not guessed. Another machine's session that is only listed here is in Needs attention when that machine's attention feed says so, otherwise in the place its stored triage and listed state give.

### Stored state (binding)

Only the person's acts are stored: `snoozed` with a time or none ("until I wake it"), `completed`, or `open` (woken or reopened by hand), each with when it was done, keyed by session address. Everything else in the table above is derived, so there is no job that moves sessions and nothing to repair after a crash. Quiet is derived and never written.

It is kept in the index, in a table added without moving `user_version`, for the machine's owner. The installed MAWS and this build open the same profile in turn, and the older one must go on working: it ignores the table, and a completed session is an ordinary open one there, since completing never sets `archived`. New commands and events on the wire are additive, with the minor raised; an engine host or daemon of the previous minor leaves the acts unavailable with the reason and breaks nothing else.

Completing, snoozing and waking change where a session is listed and nothing else: they do not stop work, close tabs, send anything to the session, or remove a worktree. Archiving keeps its existing guarded path. Every act has an undo that restores the exact previous state, including after an archive.

`sidebar.hidden` (Hide until the next turn) is replaced by snooze. Its entries are read once as "snoozed until I wake it" where no triage is stored, and the key is left as it was for the older build. Hide and Unhide leave the menus.

A snoozed or completed session posts no "Turn finished" notification. Blocks notify as today.

### The sidebar (binding where the mockup shows it)

- A two-part switch, **Attention** and **Projects**, under the navigation; the choice persists. Attention is the default.
- Attention: Needs attention open, Working, Snoozed and Completed closed until opened, their headings staying in view while the list scrolls. Working's heading says how many run, and Snoozed's when the next one returns. Inside each, sessions are grouped by project. Projects with a blocked session come first, then by the longest wait. A session that is open but not running has a hollow mark, a running one a spinner.
- A row is one line: mark, title, age (or the wake time). Hovering shows what the session wants in the existing hover card, and replaces the age with Snooze and Complete.
- Projects: one project open at a time; opening one closes the other. Inside it the active sessions, then Snoozed and Completed folded.
- Acts in both views and in a project's list: the hover buttons, the context menu, dropping a row on a group's heading, and keys on a focused row: `⌃S` snooze, `⌃X` complete, `⌃X` on a completed one archive. After an act the focus goes to the next row, so a list can be cleared without the pointer. A toast offers Undo, also `⌘Z` while the focus is not in a text field.
- Dropping a blocked session on Working is refused with the reason, since the person's answer is what it waits for.
- The order holds while the pointer or the keyboard is in the list, as today. Nothing moves under the pointer except by the person's own act.
- Kept from today: search, pins, nesting of side threads, machines and their offline state, People, project filter and sort, quick reply, dragging a session to a pane, opening in a new tab, and every menu act other than Hide.

### The Projects page and one project's list (binding where the mockup shows it)

- A grid of cards: name, short path, up to three sessions with what they want, counts of the three places. Active projects first, then those with nothing open.
- Scratch projects are left out: ones the person did not add whose folder is gone or is a temporary one (`/tmp`, `/private/tmp`, `/var/folders`, `~/.local/share`). This is derived, so a folder that comes back brings its project back. A folder on a volume that is not mounted, or on a machine that cannot be asked, is unknown and stays listed. A line at the end says how many were left out and shows them, each with Add. A scratch project's session still appears in the Attention view by the rules above.
- Select marks several cards and removes them together. Removing uses the existing `session.projects.remove`: nothing on disk is deleted, the confirmation says so with the number of sessions, and Undo or adding the project brings it back.
- A card opens the project's list in the main area: the same places as sections, a row with title, what it wants or is doing, subagents running and age. Selecting a row shows the session's status beside it: its unread messages in full, a reply field, subagents, branch, and Open, Snooze, Complete. Enter opens the session. A composer at the bottom starts a session in that project through the existing new-session path.
- Inspecting a row does not mark it read; opening the session does. A reply is a normal send.

### Commands

`/complete`, and `/snooze` with an optional time: a duration (`45m`, `3h`, `2d`, `1w`), a clock time (`16:30`, `9pm`), `tonight`, `tomorrow [time]`, or a weekday with an optional time. No time means until woken. A time that cannot be read is answered with examples, and nothing changes. A past clock time means its next occurrence; a day without a time means 9:00. Times are local, computed on the calendar so a clock change does not shift them.

- In MAWS's composer they are the app's own commands, like `/rename`: they work for every session, whoever holds it, start no turn and reach no model.
- In a terminal session they come from a mod in `mods/`, which registers both commands, starts no turn, and is not offered to the model. MAWS may not be running, so the mod hands each act over as one file (binding contract): `<engine config home>/maws/triage/<uuid>.json`, written under a temporary name and renamed, `{"v":1,"sessionId":"<engine session id>","act":"complete"|"snooze","until":<ISO time>|null,"at":<ISO time>}`. The index applies the files oldest first, skips one older than the triage it would replace or naming no known session, and deletes each once dealt with. The folder is untrusted input: strict schema, small size limit, regular files only. An act of this kind can only move a session between lists.
- One time grammar serves both, held together by one table of cases run against each.
- MAWS never installs the mod in the person's Claude Code by itself. A setting, off by default, does it and undoes it through a documented Claude Code route.

### Component sizes

The owner finds the renewal slightly large and the original too small. The shared tokens go to the midpoint: `--text-ui` 13.5px, `--text-ui-sm` and `--text-code` 12.5px, `--text-prose` 14.5px, `--row-h` 30px, with icons and fixed control heights one step down where they were raised with the redesign. This applies to the whole app, through the tokens. Contrast, hit areas of at least 24px and the user's own zoom are unchanged.

### Not in this work

The Overview panel (it now overlaps with a project's list; the owner decides later), the Tasks page, channels and dragging sessions between projects, a generated summary of where work stands, syncing triage between machines or to the phone, an agent marking itself complete, and automatic completion when a pull request merges.

### Notes (provisional)

- `TranscriptSummary.attention` (`src/engine-host/fs/summarize.ts`) already reads the to-human messages and turn ends near the end of a transcript, and `personsWords` already tells the person's prompt from a peer's or a hook's. The addressed fact should come from there and not from a second reader. Its window is the last 64 KiB: when the person's prompt lies before it, keep the last known fact rather than reading none as "never".
- The Task Board's items and the question sheet's reach the attention table under their own ids; a non-blocking task is not actionable and must not raise a session.
- T3 Code (MIT, `~/t3code-src`, `packages/client-runtime/src/state/threadSettled.ts`) has the closest prior art: hiding is derived from a stored time against the current one, an early wake compares the request's time with the snooze's, and drag and undo are optimistic. Take the reasoning, not the code; if code is copied, add its notice.
- The list's clock: a snooze running out and the 3-day edge need a re-render at that moment, not a poll per row.
- About 550 open sessions on the owner's machine, of which about 400 start in Quiet. Rendering stays bounded.

### Empirical unknowns

- Whether a mod's registered command runs in a terminal session while a turn is running, and what it leaves in the transcript. Probe with the pinned engine and a scratch config home, no model call.
- Which documented route installs a local mod for the person's own sessions and removes it cleanly.

## Acceptance & Verification

1. With a seeded profile: a session blocked, one with a message to the person, one whose turn a peer started and which ended silently, and a script session. The Attention view shows the first two under Needs attention, the third in Working, and not the fourth. Opening the message and then another session moves it to Working; the blocked one stays.
2. Snooze for a set time by button, menu, key, drop and `/snooze`: it leaves at once, and with the clock moved past the time it is back under Needs attention, also after a restart in between. While snoozed, a new permission returns it early, a finished turn does not, and the question that was open when it was snoozed does not.
3. Complete, then reply: it is back. Complete, `⌃X` again: archived. Undo each: exactly as before.
4. A session quiet for 3 days is in the Quiet group; a pinned or blocked one of the same age is not.
5. The same profile opened by the build before this one lists every session, and after returning, the triage is intact.
6. The Projects grid leaves out a gone folder's project and a temporary one, keeps one the person added and one on an unmounted volume. Removing three at once deletes nothing on disk, and Undo restores them.
7. In a terminal session with the mod loaded from a folder and MAWS closed, `/complete` and `/snooze 2h` start no turn; MAWS places both sessions correctly at its next start.
8. Both themes, a 900px wide window, keyboard only, and VoiceOver names for marks, counts and acts.
9. The counts in the sidebar, the grid and a project's list agree for every session state above.

Verification: one architectural review of this spec; focused tests for the placing rule and the time grammar; `scripts/ci-gate.sh "$PWD" --gates static,unit,probes` and the e2e groups the change touches; `doperpowers:review-code` at xhigh on the finished branch (it crosses storage, wire, renderer and a mod); a staging app on real data, tried by the session before the owner. No merge to master.
