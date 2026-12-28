# The Fleet page: report

Executes `2026-12-27-fleet-page-design.md` (approved at `fe3991cc3d`, its architectural review folded in at `6dbffde19d`). Wire minor 115.

## Acceptance

| | What | Where it was seen |
|---|---|---|
| 1 | One place and one count on every surface; the snoozed lead; a member that answers the person; spawners that name each other; lineage unreadable | `e2e/fleet.spec.ts` (first scene) over a stand-in sminos; `triage/teams.test.ts`, `src/shared/triage/place.test.ts`, `src/main/fleet/fleet.test.ts` |
| 2 | The page as drawn at 1440, 1100, as a tab and at 380 px, light and dark | `e2e/fleet-shots.rig.ts`, 46 pictures, looked at against the drawing |
| 3 | The table's outcomes against a stand-in door; the handed-on session; the retry; passed on, then refused | `e2e/fleet.spec.ts`; `acts/move.test.ts`; `src/services/fleet-door/service.test.ts` |
| 4 | ⌃X, ⌃S, Undo, the menu, a drop on Completed; a whole team completed and taken back | `e2e/fleet.spec.ts`; `BlocksPart.test.tsx`; `triage/acts.test.ts` |
| 5 | The status: messages, a question, a reply, the arrows, what a look marks, "Write again" against a stand-in | `e2e/fleet.spec.ts`; `BlocksPart.test.tsx`; `src/main/fleet/fleet.test.ts` |
| 6 | Questions by keys alone over two sessions' sheets | `e2e/fleet.spec.ts` (second scene); `QuestionsPart.test.tsx`; `keys.test.tsx` |
| 7 | A task as a popup, and the board's own scenes | `e2e:lane-a`; `e2e/fleet.spec.ts` |
| 8 | Layouts of master and of this build, each opened by the other | A throwaway rig with both builds on the mini: the Inbox as page and tab, Fleet as page, the tab at Tasks, an open team; `ProjectsView.test.tsx` for a stored project list; `layout` cases for the task addresses |
| 9 | Idle cost and sminos's runs | `e2e/idle-cpu.rig.ts` with `IDLE_PAGE=1`, below |
| 10 | Fifty-one messages of members and one older of a lead | `inbox/messages-store.test.ts`; `src/services` messages `service.test.ts` |
| 11 | A predecessor's words; a share withdrawn | `src/main/fleet/fleet.test.ts`, `fleet-page/store.test.ts` |
| 12 | The sidebar goes and comes back, after a restart too | `e2e/fleet.spec.ts` |

**Idle cost** (Mac mini, twenty streaming sessions, 540 in all, the page open; share of one core, load 7 to 20): the window's process 5.8, 6.6 and 6.1 %, against 6.3 and 6.2 % with master's Inbox. Before the last fix the branch once measured 8.6 % in two runs: the folded sidebar's running marks went on turning, and now and then on the main thread. They stop now. sminos's runs since the launch, on a fresh profile: 16 to 31 with Fleet over a dozen runs, 13 to 24 on master with Peers open from the launch in three. The two ranges overlap; Fleet's middle is somewhat higher. Why there are so many is in the tech-debt tracker, and it is master's own behaviour.

## Checks

- Run 52221363109, at the last code commit `adfc2ed6f2`: static, unit (4 of 4), probes, `e2e:layout` (the Fleet, Inbox-attention, shell and sidebar scenes), `settings`, `lane-a`, `panel`, `library`, `requests`, `agents`: all passed.
- Run 52210872788, at `deddedcce9`: `e2e:default` passed. Run 52210713589, same commit: `remote`, `machines`, `widgets` passed; its `layout` and `settings` failed on two scenes that read rows of a sidebar that was folded, which is now invisible; both were corrected and pass in the last run.
- Run 52195106386, at `de91bcb4af`: `desk-web`, `sheet-page`, `fleet-web`, `tools`, `browser`, `side`, `transcript`, `composer` passed.
- The commits after `deddedcce9` change the channel door's proof, a press's Undo, the sidebar's search, two scenes and these documents, so the groups above were not run again for them.
- `e2e/fleet.spec.ts`, first scene, ten times in a row on the mini: ten passes, after two causes of a flake were taken out (a hover card that took the Esc, and a hand-off in the scene that came before the row was picked up).
- After the live try. Run 52281800999, at `2a068127cc`: static, unit, probes and `layout`, `settings`, `lane-a`, `panel`, `library`, `requests`, `agents`, `remote`, `machines`, `widgets`, `desk-web`, `sheet-page`, `fleet-web`, `tools`, `side`, `transcript`, `composer` passed. Run 52295258507, at `b249348100` with master merged in: static, unit, probes, `layout`, `remote`, `machines` passed.
- `e2e:default` did not pass whole in three runs on the Mac mini, which was under heavy load (13, 19 and 49 minutes): one, two and two cases failed, no case twice, none of the Fleet page (`artifacts-store:244`, `presentations-provisional:205` and `:292`, `document:576`, `presentations-export:162`). All five passed on a hosted Mac (run 52330450030, whose own two failures are for want of `pdfinfo` there; those two passed on the mini each time).

## Review

One whole-branch review at high, at `08f62d1bc6`, walking every way a waiting session could be out of sight and every channel line sent: fifteen findings. Fourteen fixed. Of the fifteenth (what a withdrawn share leaves on screen) the channel names were fixed; the edge that stands for the milliseconds until the next read was left, since a failed read clears it too. A confirming review of the fixes at medium found four more, all in what an Undo or a retried channel line claims and in the sidebar's search for a moved session; fixed. The spec's changes since its approval are those of its architectural review; nothing of the acceptance was taken away.

## The first live try

2026-12-28, a staging build on one Mac, over the sessions of two. Places, teams (against sminos's own listing), counts, the panel, Snooze, Complete, a move and their Undos were right. Changed after it:

- A status open on another Mac's terminal session watches it while it is on screen, so its reply field comes (`status/SessionStatus.tsx`, `useReached`). The watch marks nothing read; it is the one an open chat holds. Another Mac's session that MAWS runs there is followed only while a tab holds it, so its status says to open it.
- A task that stops a session on a Mac whose tasks are not here is counted and listed under Tasks, by its title, and never under Questions (`inbox/waiting.ts`, `tasks/Elsewhere.tsx`).
- A question opens at its start. Where its choices are out of sight then, the keyboard is on the question, and ↓ or ↩ goes to them (`sheet/keys.tsx`, every page that draws a sheet for going through).
- A project's and a session's name give way after all that stands beside them. Blocks of one name show the folder they are in.
- Where Complete was, a completed session has Reopen, in its status and on its row, the sidebar's rows included. Archive stands where Snooze was.
- On the Fleet page the app's notices stand at the bottom left, not under the title bar.
- "Move to a project" offers the blocks on the page and the projects the person added. Questions files a session under its block.
- "This evening" is offered only while the evening is today's.

Its reading of 21 % of a core for the open page did not come back in a rig with sixteen sessions writing five times a second: 5.6 % for the window's process on Fleet, 7.0 % with the sidebar, 2.5 and 1.1 % with nothing written. The try read the page through accessibility every few seconds, which the rig does not. Nothing was changed for it.

Not tried live: Messages, a drag by a real pointer, the hover card, the dark theme.

## Departures from the spec and the drawing

- **Channels menu.** sminos has no command that lists channels, so the menu has only those of sessions the person sees.
- **Lists.** Teams stand first in each list. A block once shown stays for the visit. A program's own sessions show only when their block is shown alone, unless one waits. The Snoozed heading says how many are quiet.
- **Status.** An open question is drawn once, and the message that asked it counts as read when the end of the question was on screen. Answers that nobody was named in and that are unread stand under "New messages" too.
- **A member the person snoozed or completed** speaks for itself: its messages are counted and listed among the person's own.
- **Tasks.** Projects that do not fit beside each other stand under others; filters and sort are behind one button; a row leaves out the task's id, its subagent and the asker's state. Decline, Dismiss and Defer close the popup as Done does. Esc in a field leaves the field first.
- **Questions.** The arrows stop beside a permission card, not in it. Esc in the answer field goes back to its question. A session's line says "Not sent" where an answer was not. The keys work in the side sheet, the local page and the hosted one too, which share the component.
- **What sminos does later** (a line it passed on) is followed for seven days, less and less often, while the app runs. After the machine's service restarts, its fate is not known.
- **"Write again"** is for this Mac's sessions and reads the last 20 turns.
- **An older service** that sends no counts by session: Messages is one list, with no line for the teams.
- **Stored layouts.** `regions.overview` stays in the file for older builds, and the shortcut keeps its id, `tab.overview`. The index has two new tables, `session_stands` and `session_written`.

## Not verified

- A line through the real `sminos channel act`, and a real Haiku call: both only against stand-ins, as the dispatch asked.
- Another Mac's sessions on the page in a real app; the cases use stand-in rows.
- The live rigs that this touches were changed and not run.

## Friction

- The MacBook's load kept every build and suite on the mini and CI.
- `python3` there has no imaging library, so pictures were viewed one by one.

## Residue

- `e2e/board-live.rig.ts` (about lines 188, 2041, 2434) looks for "session" and eight characters of an id on a card where sminos has no name for the session; the card now shows the name MAWS has. It is a live rig and was not run.
- `e2e/ux-upgrade.rig.ts` lost the step that opened the Overview; one that opens Fleet from an old profile would take its place.
- A sminos command that lists the channels a person may join, for the menu.
