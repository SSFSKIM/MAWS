# The attention sidebar: report

The build of [the attention sidebar's spec](2026-12-22-attention-sidebar-design.md) on branch `ux-attention`, from the baseline `5d8bdf37a4`, on top of `ux-renewal` (PR #1205). The spec's binding text differs from the approved one only where the design session ruled; the change to D-2 and §5.1 is in the charter's Decision Log.

## What was built

- **The rule.** `src/shared/triage/place.ts` puts a session under Needs attention, Working, Snoozed or Completed from its facts and the person's last act. Every surface asks it: the sidebar's two views, the grid, a project's list, the hover card, Overview, the Dock badge.
- **The facts.** `src/engine-host/fs/person-facts.ts` reads from the transcript what was said to the person, when they last prompted, a standing failure, and whether a program holds the session. What it cannot know it says is unknown, and an unknown never hides a session.
- **The acts.** `triage.*` on the wire, kept in a table of the index that an earlier build ignores. The wire's minor goes from 86 to 92, additively.
- **The terminal.** `/complete` and `/snooze [time]` come from a mod of MAWS's own, installed by a setting that is off, and that shows what it copies and where. They leave a file that MAWS applies at once, or at its next start.
- **The surfaces.** The sidebar's Attention and Projects views; the Projects page with its removal of several projects; one project's list with the status beside it and a field that starts a session.
- **Sizes.** The app's text, rows and controls at the midpoint the charter records.

## Behaviour worth knowing

- A waiting session on a machine that is offline stays under Needs attention, greyed, and is counted there. The Dock badge leaves it out.
- Archiving one session, by button, menu or key, asks nothing when its process only waits. The engine host decides in the step that ends it, and the sheet comes where a turn, a waiting prompt, background work, a schedule or an open request would end, or where the host cannot read that: a session resumed after an unclean stop, until its first turn has ended. A session a terminal holds is refused with a line that says so. Undo is offered either way.
- An archive with no question does not offer to remove the worktree it leaves empty. The sheet does, and so do Archived sessions and Worktrees.
- A project that is only on another machine opens the full composer with the words; the person presses Send there.
- While the build before this one runs with automatic archiving on, it can archive a snoozed session: it knows no snooze.

## The whole-branch review (`xhigh`)

Range `7f93143f10..1bdcaaefc1`, ten reviewers and one verifier: 45 findings, 2 critical, 41 important, 2 nits; 39 confirmed and 6 plausible. One fix wave took 29. Fourteen are in `docs/tech-debt-tracker.md` with their reasons, and two were dismissed. The wave itself was not reviewed again; its tests and the runs below are what stands for it. The later change of when an archive asks had a review of its own (`medium`): four findings, three fixed, the fourth the worktree offer named above.

The two critical ones, both fixed:

- A second `⌃X` could archive a session whose process was still alive, and so stop a turn that had just begun. The engine host now decides, in the step that ends the process.
- A wait that arrived elsewhere could push the row just completed out of its capped list, so that a second `⌃X` reached the session next to it. The row now stays where the keyboard finds it.

What the other fixes changed, by theme:

- **Facts:** an answer counts once its turn is over, Stop hooks included; a sheet that was only dismissed is no reply; a rewritten transcript is read afresh; an old file's prompt is looked for past its tail; a finished turn is announced after its facts are in.
- **Held lists:** a wait that arrives under the pointer is counted in the heading or a corner notice whatever section it was in; Quiet stays while it holds rows; the keyboard keeps its session when a row is replaced.
- **Acts:** Undo after the archive sheet; a terminal's act stands over an earlier build's Hide; the snooze menu opens at the row it was asked from; the wire refuses `triage.*` from another profile's link.
- **Projects page:** the grid follows a project added or removed while no session changes; a list takes a dropped row; unread messages are read back to where the person last looked; drafts and failures of a start stay with their own project.

Dismissed: a person may link their own configuration folder elsewhere, and a waiting child shown without its parent is how the Attention view is meant to read.

Left in the tracker, from this review: a reply still queued does not end a snooze; a wait known only from another machine's listing is counted from when each window first saw it; nothing is archived while an engine host of the build before runs; Undo after a held removal was delivered; old wrong continuation links; the same act twice from two windows; an undeletable hand-over file after 30 days; a deferral lifted by hand; a folder replaced between look and act; a stale attention feed over a fresh listing; an act sent as `/clear` splits the conversation; a tie to the millisecond. Beside them: Stop hooks longer than 30 seconds, and a bridge request with no time.

## Acceptance

E2E is `e2e/attention.spec.ts` where no other file is named; it reads built transcripts through the engine host, not seeded answers.

| # | Met | By |
| --- | --- | --- |
| 1 | yes | e2e, first case |
| 2 | yes | e2e for the time, the restart and the terminal's snooze; `acts.test.ts`, `place.test.ts` and the component tests for button, menu, key and drop, and for what wakes it |
| 3 | yes | e2e for the undo after a newer act; `acts.test.ts` and `Sidebar.test.tsx` for the double `⌃X` and undo |
| 4 | yes | e2e for Quiet; `place.test.ts` and `places.test.ts` for the exceptions |
| 5 | yes | `e2e/cross-build.spec.ts`, "(triage, both ways)", against the build before; the hidden session on a machine that is off by `service.test.ts` |
| 6 | yes | `grid.test.ts`, `folders.test.ts`, `ProjectsView.test.tsx` |
| 7 | yes | the probe `attention-triage-mod` on the pinned engine for no turn; e2e, second case, for the placing at the next start, from files as the mod writes them |
| 8 | in part | both themes and 900 px by picture; keyboard by component tests; accessible names asserted. **VoiceOver was not listened to** |
| 9 | yes | `person-facts.test.ts`, recorded transcripts among its cases |
| 10 | yes | e2e, second case; `person-facts.test.ts` for the peer's later turn |
| 11 | yes | `places.test.ts`, `place.test.ts`, `service.test.ts` |
| 12 | yes | `service.test.ts` for the archive's guard |
| 13 | yes | e2e for the future time; `service.test.ts` for the rest |
| 14 | yes | e2e |
| 15 | yes | e2e for the states of its profile; `places.test.ts` and `grid.test.ts` for the rest |

The staging trial on the owner's own data has not been made with this head; the design session builds that app from `ux-renewal`.

## Checks

All on GitHub Actions, on committed code.

| Head | Run | Passed |
| --- | --- | --- |
| `29a8c017ff`, the branch's last code | 51043848557 | types, lint, docs, all four unit parts, probes; e2e side, remote, settings, cross-build |
| `8208d686c1`, before the archive's last fixes | 51002077329 | e2e layout (`attention.spec.ts` is in it), requests, tools, lane-a, to-human, machines, c12, composer, widgets, remote, cross-build; default with 212 passed and one failed |

The one failure in default was the archive sheet that lost the keyboard, fixed since (Friction, below). `dialogs.test.tsx` holds the fix; **the end-to-end case itself has not passed with it yet**. The first run was cancelled with default still queued: the design session runs default, with these specs, on `ux-renewal` with this branch merged. As the case failed once in eight, one pass there says little; it is worth repeating.

On earlier heads: discover passed (50952994847). supervisor-daemon had 33 passed and 2 failed (`supervisor.spec.ts:1654` and `:1655`), as on `ux-renewal` without this branch (50964725875).

Not run:

- VoiceOver by ear, and a second real machine; the machine cases use a second daemon on one.
- The live and paid specs and the rigs, except `attention-shots`: they were moved to the new sidebar by reading only.
- A look at the component sizes surface by surface: only the pictured surfaces were looked at.

## Pictures

In `~/.local/share/maws-attention/pictures/final2/`, invented data, light and dark, 1440 and 900 px wide; `dense-` has names and numbers as a busy machine has them, `mockup-` the mockup's. They are of the build just before the fix wave, except `projects-drop` and `projects-new`, which are of the build after it. The fix wave changed no resting look. Start with `dense-sidebar-open`, `dense-sidebar-hover`, `dense-sidebar-snooze`, `dense-projects-grid`, `dense-projects-list-open`, `dense-projects-remove` and `dense-projects-left-out`, each `-wide-light.png`. `e2e/attention-shots.rig.ts` takes them again.

## Friction

- A sheet that opened while its row's menu was still closing lost the keyboard to the row, and Enter then opened the session behind it. The end-to-end run met it once in eight; the sheet now holds the keyboard, and the menu's Archive waits until the menu has closed.
- The desktop's own pointer reaches a hidden window and takes a pictured hover or drag away, so those pictures are taken with several tries, or with the page's own drag events.
- CI's docs job was cancelled in several hosted runs when its own fetch hung.
