# The attention sidebar, triage and the Projects page

Parent: `docs/charter.md` (D-2, §5.1, §5.7; C4, C5, C7; X1, X2) at 5bd248378. Branch `ux-attention`, to be merged into `ux-renewal` (PR #1205). The approved picture is [`mockups/attention-sidebar.html`](../../../mockups/attention-sidebar.html); open it in a browser. Its names and messages are invented, and where its script behaves differently from this text, this text holds.

## Purpose

The owner runs dozens of sessions over many projects. Today's sidebar is ordered by project, so finding what waits for them means reading every project, and the unread mark is on for almost every active session because agents' messages to each other raise it (83 of 94 active sessions in a day, where about 36 had something for the person). After this change the sidebar opens on what needs the person, grouped by project inside each group. Whatever is not for now can be put away in one act: snoozed until a time, or completed. The project remains a second view, and the Projects page becomes a grid that is easy to prune, where each project opens as its own list of sessions.

It must not become a mailbox full of agent chatter, lose a session that waits for the person, or require upkeep to stay short.

## Progress

- [x] (2026-12-22) Owner approved the mockup and the rules below, with two changes: Needs attention rows show the title only, and the app's components shrink slightly.
- [x] (2026-12-22) Architectural spec review folded: facts, occurrences, revisions, handover and archive rules below.
- [x] (2026-12-22) Triage state, facts and commands, reviewed (`high`), sixteen findings fixed.
- [x] (2026-12-22) Sidebar, Projects page and project list.
- [x] (2026-12-22) Commands in terminal sessions, and the setting that installs them.
- [x] (2026-12-22) Component sizes; the charter's entry.
- [x] (2026-12-22) Whole-branch review (`xhigh`), 45 findings: 29 fixed, 14 logged, 2 dismissed.
- [ ] Staging app tried by the owner.

## Design

### Words

**Triage** is the place of one session for the person: *Needs attention*, *Working*, *Snoozed* (with *Quiet for 3 days* inside it), *Completed*, or *Archived* (in no list). **Blocked** means an actionable attention item is open for the session (`isActionable`, `src/shared/attention/kinds.ts`): a question, a permission, a plan, an error, a blocking task. **Addressed** means the agent sent the person a message through the to-human tool, or ended a turn that the person's own prompt started. A turn started by another agent, a task notification, a timer or a hook, which ends without a message to the person, addresses nobody.

### The facts it needs (binding)

The place is only as good as its facts, and today no reader has them all: the transcript summary carries text marks, the last failed end and a foreign prompt, only from a transcript's last 64 KiB, and main is told of them only for sessions open in a tab. The engine host therefore derives, for every session on this machine whether or not a tab shows it:

- when the person last prompted it, steers and queued prompts included;
- when it last addressed the person: an accepted call of the message tool, or the end of a turn whose opening prompt was the person's;
- whether an error stands: the last turn that ended in one, with no prompt of the person's and no answer of the agent's since (until 25 December a peer's later turn did not clear it, and a possible error further back than the reader looks counted as one: sessions other sessions drive stood under Needs attention as stopped while they worked). This is triage's own reading; the attention item and its retirement when seen stay as the charter has them;
- whether it is a script session. Its prompt is a program's, so the end of its turn addresses nobody; a message through the to-human tool does.

A teammate's report can be written as an ordinary user row with no origin, and a steer as an attachment, so who opened a turn is decided from the engine's evidence for each form and not from the row's type. The live stream and the file give the same answer for the same conversation. When the last 64 KiB do not settle a fact, the reader goes back further, up to a bound; for an address this is needed only for sessions active in the last 3 days, since older ones are Quiet whatever it says, and a standing error, which outranks Quiet, is the last thing in its file. A file longer than the reader looks says so (`cut`), and that alone raises no session: sessions that other sessions drive write past any bound. The facts carry the version of the rule that made them, so transcripts the index already knows are read again after an upgrade or after an older build has run. A fact that cannot be settled is *not known*, which, but for that, is never read as "nothing".

**Held elsewhere.** A terminal's or background job's session without a live bridge reports no requests. Its registry record and job state (`state`, `tempo`, `needs`) are read for a wait. While a live process holds a session and nothing says that it is idle, the session is not Quiet, and its mark says its state is not known.

**Occurrences.** A wait is identified by its item, not by a time: a deferred task comes back with its old creation time, and a bridged request may be stamped again after a restart. Each stored act records what it **covers**: the waiting occurrences open at that moment, a deferred task's identified with its due time, and, for a move to Working, the last address. A wait is new when the act does not cover it. Every open item is checked, not only the oldest.

### One rule decides the place (binding)

A pure function in `src/shared` takes a session's facts, its stored triage and the time, and answers its place. Every surface (both sidebar views, the Projects grid, a project's list) reads that one function, so their counts always agree. In order:

| # | When | Place |
|---|---|---|
| 1 | archived | none |
| 2 | stored `snoozed`, its time has not come, no block or error that the act does not cover, and no later prompt of the person's | Snoozed |
| 3 | stored `completed`, and since then no block or error that the act does not cover, nothing addressed, no prompt of the person's | Completed |
| 4 | blocked, or an error stands | Needs attention |
| 5 | not pinned, known to have no turn or background work running, and nothing happened for 3 days | Snoozed, under Quiet |
| 6 | addressed, or a snooze ran out, later than both the person's last look and their last prompt, and not covered by a move to Working | Needs attention |
| 7 | otherwise | Working |

- An unread message three days old goes quiet (5 before 6). Blocked sessions never do (4 before 5). "Happened" counts the session's activity, the person's prompt, a snooze running out, and a wake or reopen by hand; otherwise a session woken by hand would go straight back.
- A block that already stood when the person snoozed is what they chose to see later, so it does not wake the session, also across a restart. A block that opens afterwards does. Replying ends the snooze. Finished work does not: it waits for the time the person set.
- A snooze that runs out returns the session to Needs attention even if its last message was read. That reminder is the reason to snooze.
- Reading moves an addressed session to Working once the person **leaves** it, not under their eyes: the session on screen keeps its place until another is shown. The unread mark's own rule (`src/services/index/source.ts`) is not changed.
- Script sessions (the engine's SDK entry points other than MAWS's own, in which the person has never typed a prompt after the first) are left out of the Attention view, and appear in their project's list. One that is blocked by an open item, or that the person snoozed or completed, is shown like any other. A standing error alone does not bring one in: no person is behind it, and its project's list shows it under Needs attention.
- **A wait is never out of sight.** A blocked session and a snooze that ran out appear in the Attention view even when their project is removed from MAWS, is a scratch project, or is unknown, under the project's or folder's name. Removing a project takes its other sessions out of every list.
- Being scratch, unknown, or in a folder that is gone concerns the lists of projects only. In the Attention view such a session follows the ordinary rules, its messages included, under its project's or folder's name: the person may have asked for that work, and nothing they talked to is reachable by search alone.
- What is not known is not guessed. Another machine's session that is only listed here is in Needs attention when that machine's attention feed says so, otherwise in the place its stored triage and listed state give. Where only the listing says that it is waiting, that is one occurrence, from when it was first seen waiting until it is seen otherwise.

### Stored state (binding)

Only the person's acts are stored: `snoozed` with a time or none ("until I wake it"), `completed`, or `open` (woken or reopened by hand), each with when it was done, a revision and what it covers. An act on an unread session that moves it to Working covers its last address without marking the transcript read; a wake by hand covers nothing, so an unread message is back under Needs attention. Everything else in the table above is derived, so there is no job that moves sessions and nothing to repair after a crash. Quiet is derived and never written.

It is kept in the index of the machine the person is sitting at, in a table added without moving `user_version`, keyed by the session's full address. It is that profile's own view: an act on another machine's session is written here, needs no local record and no link, and is never sent to that machine. The process that owns the index is the only writer. Every act, from a window, the migration or a file, becomes the next revision there, and windows follow its events.

Undo is a new act that restores the previous content, accepted only while the revision it undoes is still the current one; otherwise it changes nothing and says that the session has changed since. Repeating an act that already holds changes nothing: `/complete` on a completed session stays completed and never archives.

The machine's inactivity archiving, automatic and by command (`src/services/sessions/inactive-archive.ts`), passes over a snoozed session and one whose reminder the person has not seen. The previous build does not know the table: with that opt-in sweep on, it can archive a snoozed session while it is the one running. That is the limit of the downgrade, and it is written in the release note.

The installed MAWS and this build open the same profile in turn, and the older one must go on working: it ignores the table, and a completed session is an ordinary open one there, since completing never sets `archived`. New commands and events on the wire are additive, with the minor raised; an engine host or daemon of the previous minor leaves the acts unavailable with the reason and breaks nothing else.

Completing, snoozing and waking change where a session is listed and nothing else: they do not stop work, close tabs, send anything to the session, or remove a worktree. Archiving keeps its existing guarded path, which may stop a running process, so archiving one session, by its button, menu or key, asks first while it is still running: a turn, an accepted or queued prompt, a background command, a subagent, a schedule or an open request that the archive would end, or work that cannot be read. A process that only waits for the next prompt is ended with the archive, unasked, and the engine host decides which it is in the step that ends it. A session a terminal holds is archived where it runs. Undoing an archive brings the session back to the list and place it had, not a process that was stopped.

`sidebar.hidden` (Hide until the next turn) is replaced by snooze. Its entries are read once as "snoozed until I wake it" where no triage is stored, and the key is left as it was for the older build. Hide and Unhide leave the menus.

A snoozed or completed session posts no "Turn finished" notification. Blocks notify as today.

### The sidebar (binding where the mockup shows it)

- A two-part switch, **Attention** and **Projects**, under the navigation; the choice persists. Attention is the default.
- Attention: Needs attention open, Working, Snoozed and Completed closed until opened, their headings staying in view while the list scrolls. Working's heading says how many run, and Snoozed's when the next one returns. Inside each, sessions are grouped by project. Projects with a blocked session come first, then by the longest wait. Working is ordered by what the person last asked for something, projects and running sessions alike, since an order by activity moves its rows all the time. A session that is open but not running has a hollow mark, a running one a spinner.
- A row is one line: mark, title, age (or the wake time). Hovering shows what the session wants in the existing hover card, and replaces the age with Snooze and Complete.
- Projects: one project open at a time; opening one closes the other. Inside it the active sessions, then Snoozed and Completed folded.
- Acts in both views and in a project's list: the hover buttons, the context menu, dropping a row on a group's heading, and keys on a focused row: `⌃S` snooze, `⌃X` complete, `⌃X` on a completed one archive. After `⌃X` or `⌃S` the row stays in its place, drawn in its new state and still focused, until the focus or the pointer leaves it: a second `⌃X` then archives that same session, as in `claude agents`, and never touches the next one. `⌃X`, `↓` clears a list without the pointer. A toast offers Undo, also `⌘Z` while the focus is not in a text field.
- Dropping a blocked session on Working is refused with the reason, since the person's answer is what it waits for.
- The order holds while the pointer or the keyboard is in the list, as today. Nothing moves under the pointer except by the person's own act.
- Kept from today: search, pins, nesting of side threads, machines and their offline state, People, project filter and sort, quick reply, dragging a session to a pane, opening in a new tab, and every menu act other than Hide.

### The Projects page and one project's list (binding where the mockup shows it)

- A grid of cards: name, short path, up to three sessions with what they want, counts of the three places, Quiet left out of the snoozed ones in every count and given its own. Active projects first, then those with nothing open.
- Scratch projects are left out: ones the person did not add whose folder is gone or is a temporary one (`/tmp`, `/private/tmp`, `/var/folders`, `~/.local/share`). This is derived, so a folder that comes back brings its project back. A folder on a volume that is not mounted, or on a machine that cannot be asked, is unknown and stays listed. A line at the end says how many were left out and shows them, each with Add. A scratch project's sessions appear in the Attention view like any other's.
- Select marks several cards and removes them together. Removing uses the existing `session.projects.remove`: nothing on disk is deleted, the confirmation says so with the number of sessions, and Undo or adding the project brings it back.
- A card opens the project's list in the main area: the same places as sections, a row with title, what it wants or is doing, subagents running and age. Selecting a row shows the session's status beside it: its unread messages in full, a reply field, subagents, branch, and Open, Snooze, Complete. Enter opens the session. A composer at the bottom starts a session in that project through the existing new-session path.
- Inspecting a row does not mark it read; opening the session does. A reply is a normal send.

### Commands

`/complete`, and `/snooze` with an optional time: a duration (`45m`, `3h`, `2d`, `1w`), a clock time (`16:30`, `9pm`), `tonight`, `tomorrow [time]`, or a weekday with an optional time. No time means until woken. A time that cannot be read is answered with examples, and nothing changes. A past clock time means its next occurrence; a day without a time means 9:00. Times are local, computed on the calendar so a clock change does not shift them.

- In MAWS's composer they are the app's own commands, like `/rename`: they work for every session, whoever holds it, start no turn and reach no model.
- In a terminal session they come from a mod in `mods/`, which registers both commands, starts no turn, and is not offered to the model. MAWS may not be running, so the mod hands each act over as one file (binding contract): `<engine config home>/maws/triage/<uuid>.json`, written under a temporary name and renamed, `{"v":1,"sessionId":"<engine session id>","act":"complete"|"snooze","until":<ISO time>|null,"at":<ISO time>}`. The index applies the files oldest first and removes each after its act is committed; the file's id is stored with the act, so a crash between the two repeats nothing and does not bring back what was undone.
  - *Which session.* The act belongs to the conversation that had that engine session id: followed through a confirmed continuation (a move to the background, a resume), never onto the new conversation after `/clear`. A session that is not known yet keeps its file until discovery has settled, for at most 7 days, and then the file is dropped with a log line.
  - *When.* `at` is not trusted: a time in the future, or one later than the file's own modification time, is replaced by the earlier of the two. An act older than the triage it would replace is dropped. It covers only waits known to have opened before it.
  - *What it can do.* Anything running as the person can write this folder, as it can their transcripts. A strict schema, a small size limit and regular files only; the act moves one session between lists, and a new wait still raises it and still notifies.
- One time grammar serves both, held together by one table of cases run against each.
- MAWS never installs the mod in the person's Claude Code by itself. A setting, off by default, does it and undoes it through a documented Claude Code route: a plugin folder under `<engine config home>/skills/` ([documentation](https://code.claude.com/docs/en/plugins/loading.md)). On copies the app's `mods/maws-triage` there; off deletes that folder, only when its manifest is the mod's; nothing else of theirs is written. The folder is the setting's whole state, so one deleted by hand is off, and a copy from an older MAWS is replaced at start. The row says at rest what is copied and where. An organization's managed settings can keep Claude Code from loading it, without an error MAWS could show.

### Component sizes

The owner finds the renewal slightly large and the original too small. The shared tokens go to the midpoint: `--text-ui` 13.5px, `--text-ui-sm` and `--text-code` 12.5px, `--text-prose` 14.5px, `--row-h` 30px, with icons and fixed control heights one step down where they were raised with the redesign. This applies to the whole app, through the tokens. Contrast, hit areas of at least 24px and the user's own zoom are unchanged.

### Not in this work

The Overview panel (it now overlaps with a project's list; the owner decides later), the Tasks page, channels and dragging sessions between projects, a generated summary of where work stands, syncing triage between machines or to the phone, an agent marking itself complete, and automatic completion when a pull request merges.

### Notes (provisional)

- Start from what exists: `summarize.ts` and `backfill.ts` (`opensTurn`, `startsTurn`), `message-call.ts` for accepted message calls, and the live digest. One set of predicates for the live stream and the file.
- The Task Board's items and the question sheet's reach the attention table under their own ids; a non-blocking task is not actionable and must not raise a session.
- T3 Code (MIT, `~/t3code-src`, `packages/client-runtime/src/state/threadSettled.ts`) has the closest prior art: hiding is derived from a stored time against the current one, an early wake compares the request's time with the snooze's, and drag and undo are optimistic. Take the reasoning, not the code; if code is copied, add its notice.
- The list's clock: a snooze running out and the 3-day edge need a re-render at that moment, not a poll per row.
- About 550 open sessions on the owner's machine, of which about 400 start in Quiet. Rendering stays bounded.

### Settled by probes (engine 2.1.337, `spikes/protocol-probe/findings-attention-triage-mod.txt`)

- A mod's registered command runs in a terminal or an attached background session while a turn runs, starts no turn and sends no request. It leaves two `system` rows of subtype `local_command`, written after the turn's last answer when one was running and carrying the time of the command, so they are out of order. They are no prompt of the person's; the next real prompt's request carries the command's name, as for every local command.
- The install route is the one above. A marketplace also works but leaves traces in `settings.json` and `plugins/`; `--plugin-dir` writes into the folder it names.
- In a session MAWS runs, the engine neither lists nor runs either command.

## Acceptance & Verification

1. With a seeded profile: a session blocked, one with a message to the person, one whose turn a peer started and which ended silently, and a script session. The Attention view shows the first two under Needs attention, the third in Working, and not the fourth. Opening the message and then another session moves it to Working; the blocked one stays.
2. Snooze for a set time by button, menu, key, drop and `/snooze`: it leaves at once, and with the clock moved past the time it is back under Needs attention, also after a restart in between. While snoozed, a new permission returns it early, a finished turn does not, and the question that was open when it was snoozed does not.
3. Complete, then reply: it is back. `⌃X` twice on one row archives that session and leaves the next alone; `/complete` twice does not archive. Undo each. With two windows, an undo after the other window's newer act changes nothing and says so.
4. A session quiet for 3 days is in the Quiet group; a pinned or blocked one of the same age is not, nor one whose terminal is alive with its bridge gone.
5. The same profile opened by the build before this one lists every session, and after returning, the triage is intact. Hidden sessions from that build, one of them on a machine that is off, appear as snoozed.
6. The Projects grid leaves out a gone folder's project and a temporary one, keeps one the person added and one on an unmounted volume. Removing three at once deletes nothing on disk, and Undo restores them.
7. In a terminal session with the mod loaded from a folder and MAWS closed, `/complete` and `/snooze 2h` start no turn; MAWS places both sessions correctly at its next start.
8. Both themes, a 900px wide window, keyboard only, and VoiceOver names for marks, counts and acts.
9. The facts come from recorded transcripts and not from seeded answers: a teammate's report with no origin, the person's steer inside a turn, a prompt further back than the last 64 KiB, and an accepted message call followed by a large tool result.
10. A snoozed terminal session in no tab fails: it is under Needs attention, also when MAWS was closed at the time. A peer's later successful turn does not clear it.
11. A permission that opens in a removed project's session is in the Attention view. A deferred blocking task that comes due raises a completed session. A question already open when its session was snoozed does not wake it after a bridge reconnect or a restart.
12. With 7-day automatic archiving on, an 8-day-old session snoozed until tomorrow is there tomorrow.
13. A file with a future `at` does not outlast a later act or hide a later question; a file for a session MAWS has not discovered applies once it has; one written before `/clear` does not touch the conversation after it; a crash between commit and removal applies it once.
14. A message dropped on Working stays there, unread in its transcript, until the next one arrives.
15. The counts in the sidebar, the grid and a project's list agree for every session state above.

Verification: one architectural review of this spec; focused tests for the placing rule and the time grammar; `scripts/ci-gate.sh "$PWD" --gates static,unit,probes` and the e2e groups the change touches; `doperpowers:review-code` at xhigh on the finished branch (it crosses storage, wire, renderer and a mod); a staging app on real data, tried by the session before the owner. No merge to master.

## Outcomes & Retrospective

The sidebar lists by who has to act, in the four places above, and one rule computes them for the sidebar, the Projects page, a project's list, the hover card, Overview and the Dock badge. The person puts a session away by row, menu, key, drop or a terminal's command, and it comes back by itself when it needs them. Nothing is stored but their acts. What was checked and what was not is in the [report](2026-12-22-attention-sidebar-report.md); what was left has its rows of 2026-12-22 in `docs/tech-debt-tracker.md`.

Not yet done: a trial on the owner's sessions, VoiceOver by ear, and a second real machine.

What the work taught:

- The facts are the hard part, not the lists. Two reviews found most of their serious faults in what a transcript says about the person: an answer that a Stop hook sends back to work, a sheet that was only dismissed, a file written anew. Recorded transcripts found them, and reading a file in pieces and in one go must give the same facts, which a test now holds.
- A list that holds still under the pointer has to say what it holds back. Every such list first hid a new wait somewhere: under a cap, in an empty section, or with a row that was already listed. Compare what a surface shows with the live places, not with its last change.
- A wait has more than one witness (the terminal, its bridge, another machine's listing), and each names it in its own way and time. What an act covers is therefore compared by time and by name, and where neither is certain the session comes back.
