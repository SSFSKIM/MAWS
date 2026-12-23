# Pull requests in the app: as built

The account of [the design](2026-12-22-pull-requests-design.md) on branch `ux-github`, from its baseline `1c347838fa`: phases G1 (reading) and G2 (acting) first, then [G3](#g3-in-a-session) (the tab in a session, links in messages, the row's mark), which starts from `8c3b4dfe91`. Every run named here used an invented GitHub; nothing was read from or written to a real repository with the login of this Mac.

## What there is

- **The page**, beside Projects in the left sidebar: open pull requests of every project's repository in three groups, finished ones apart, search, a row beside the list, several merged or closed at once.
- **One pull request** (`src/renderer/src/pulls/PullView.tsx`): the gate and its merge, Overview, Conversation, Checks with their logs, Files, the menu, and the box with two equal buttons. G3 places it: `<PullView pull projects? onClose? />`, from about 390 to 900 px wide.
- **The service** in main (`src/main/pulls/`): GitHub through this Mac's `gh`, typed commands only, answered for the app window's own page alone.
- **Who made it**: the engine's report of a creation is kept on the session's record.
- **Tell the session about changes** (`src/main/pulls/tell.ts`).

## Acceptance

| Item | Shown by |
| --- | --- |
| 1. Each state read rightly; only a ready one offers Merge | `pulls.test.ts` "what GitHub says of a pull request"; `PullsPage.test.tsx` "answers first whether it can be merged"; journey 1 |
| 2. A moved head merges nothing and the bar appears; a review overtaken by a push; no approval of one's own; later commits named | `pulls.test.ts` "merges nothing when the head moved", "approves the shown commit of another's"; `PullsPage.test.tsx`; journey 2 |
| 3. One question naming method, base and commit; GitHub's sentence; an unanswered merge read again and not repeated; several, each told rightly | `pulls.test.ts` "a question"; `PullsPage.test.tsx`; journey 2 |
| 4. Refused to every caller but the app's page, reading included, before any `gh` runs; text posted as written | `pulls.route.test.ts`; `pulls.test.ts` "hands text to gh as data"; journey 3 |
| 5. A stranger's words drawn inertly, no request leaving; to the message box as quoted material, unsent | `egress.test.ts`, `PullsPage.test.tsx`, `reading.test.ts`; journeys 3 and 4 |
| 6. Forty pull requests of ten repositories in one request; nothing read off screen | `pulls.test.ts` "the list"; journey 1 |
| 7. No `gh`, signed out, no access, offline, allowance nearly spent: said, with the last answer dated | `pulls.test.ts` "an answer that does not come"; journey 1 (signed out) |
| 8. The author outlives a restart, its branch and the archive; a mention or a checkout makes none; two of one turn both kept | `source.test.ts` "keeps the pull requests a status says the session created"; `reading.test.ts` "whose pull request it is" |
| 9. Send to session opens it with the text after what was typed | `Editor.test.tsx`, `PullsPage.test.tsx`; journey 3 |
| 10. Told once with nothing on screen; the cap; a stopped, completed or terminal-held session left alone | `tell.test.ts` |
| 11. A fork's work opens no worktree before its question is answered | `worktree.test.ts`, `PullsPage.test.tsx`; journey 4 |

The journeys are the first four cases of `e2e/pulls.spec.ts`, in the app with a throwaway profile. The pictures are 11 scenes at 1440 and at 700 (the view then about 460 wide), light and dark.

## Decisions that can be taken back

1. A comment from the account this Mac is signed in to is told to the session like any other, so one the owner types on github.com is told too (settled with the design session).
2. The trust question is asked only for work from a fork, not for every author.
3. Where no session reported making a pull request, one that is alone on its branch is offered as "Works on this branch".
4. A failing check that is not required, or an open comment, puts a row under "Something to settle"; the merge is still offered in its view.
5. "Send to session" puts the text at the end of the message box.
6. A worktree is named `pr-N`, and a new chat opens there.
7. "Merge when checks pass" merges at once where everything has passed by the time it is confirmed.

## Findings of the review that were logged and not fixed

The xhigh panel gave 38 findings. 29 are fixed. Of the other nine, all in `docs/tech-debt-tracker.md` ("Pull requests in the app"):

**Merging**

- *Protections at the moment of the merge* and *the base branch at the moment of the merge* (two findings; the first was called critical). GitHub's merge can be held to the commit and to nothing else, so a rule, an approval or a base branch that changes in the moments between the fresh look and the merge is not caught, and for an administrator GitHub would merge past the rule. The panel's remedy is to offer no direct merge where the account could bypass a rule, which for the owner's own repositories is every merge. `gh` has the same moment.
- *The list's way of merging* (fixed for the default branch): on another base branch the row may offer a way that its rules refuse. Nothing is merged then, and the reason is said.

**Telling a session**

- *Where eligibility is enforced* (fixed in MAWS's own steps; the panel called it critical): the session is looked at again as the last thing before the send, and a waiting prompt of the person's is never sent. What happens between that look and the engine host's queue is not caught; it would take a check inside the engine host.
- *A stop kept for good*: a stop in the very moments MAWS quits may not be known at the next start, so a later change could wake that session.
- *Queue admission as delivery*: a message counts as arrived when the engine host took it. If the host ends before the engine read it, nothing is sent twice, and the queue shows it as uncertain.
- *More than ten replies in one thread within a minute* are told with a smaller number.

**Reading**

- *A push whose pull request the engine does not name* (fixed for those it names) shows with the next minute.
- *The reason a long pull request was read in part* (fixed for the list): the view says that a part is missing, and not that the allowance ran out.

Nothing about posting was left.

A second, single review of the fixes found six more, all small: two false messages after a partial read, the age of rows kept from an earlier list, files after the base moved on, the branch of a merge whose answer was lost, and the words for a merge queue. All six are fixed.

## Checks

- [Hosted run 51030439326](https://github.com/SSFSKIM/MAWS/actions/runs/51030439326) on `e8c7100447`: types, lint, the unit suite, probes and docs pass. `e2e:cross-build`, two cases of which failed on earlier commits, passes in [run 51146723515](https://github.com/SSFSKIM/MAWS/actions/runs/51146723515).
- On this Mac, the four journeys of `e2e/pulls.spec.ts` and the 11 pictured scenes pass on a build of the same sources.

## Not verified

- Nothing ran against the real GitHub, by rule. The queries were checked against GitHub's published schema, and the answers' shapes come from it and from T3 Code; a first look at a real repository is still owed.
- No real `gh` merged, queued or armed anything, and no pull request in a real merge queue was seen.
- "Tell the session" was run against a stand-in session in its tests, not a live one in the app.

## G3: in a session

**What there is.** A pull request is a tab of a session's space, a registered tool (`src/renderer/src/pulls/PullTool.tsx`, opened through `open.ts`), so both places, the moves, the stored form and what an older build reads came with it. It is called `#128` and its title, and its icon has the state's colour.

| What must hold | Shown by |
| --- | --- |
| 12. A plain click opens the tab beside the chat; a second click brings that one forward, in whichever place it stands; ⌘-click leaves the app | `session.test.tsx` "a pull request's address in a conversation"; journey 5 |
| A link in a guest's chat acts for the guest's session, and changes nothing the shown session has on screen | `session.test.tsx` "lands in the space…", "changes nothing…" |
| The row's mark while one its session created is open: a 13 px icon with a name, its words in the session's card too, which the keyboard opens | `session.test.tsx` "the mark on a session's row"; `pulls.test.ts` "what the marks…"; journey 5 (it goes when the pull request is merged from its tab) |
| The side card's pull request opens the tab; ⌘-click goes to GitHub | `PushState.test.tsx` |
| 13. Both themes, wide and narrow, nothing clipped | five pictured scenes at 1440 and 700, the view 508, 390, 340 and 280 px wide, checked for anything cut |
| 6. Nothing is read by a tab that is not on screen | `session.test.tsx` "reads nothing while its place is not on screen" |

Journey 5 is the last case of `e2e/pulls.spec.ts`.

**Decisions that can be taken back.**

1. The marks have a small read of their own: the state of the pull requests sessions created, in one request every five minutes while the session list is on screen, sooner after an act or a session's report, never for one that was merged. Rule 6 and item 6 of the design now say so.
2. Only the session that created a pull request gets its mark. That fact is kept since this branch, so older sessions have none.
3. The right sidebar opens 520 px wide for a pull request, as the drawing does, where other small tools get 360. A width the person set is kept.
4. A link to one part (`/files`, `/checks`, a comment) opens the tab on that part, not on the comment itself.
5. A pull request link in a terminal goes to the browser as before, since a terminal opens links on ⌘-click only.
6. A tab stays at the commit its reader was at while it is behind another tab, so coming back shows the bar about new commits rather than the new commits.
7. "Send to session" from a tab whose pull request no session created offers the session on its branch first, then the tab's own.

**Review.** One review (high) of `8c3b4dfe91..94b78f6eac` gave four findings: merged pull requests could take an open one's place among the marks; a link pressed in one session could turn the part another session's tab showed; the tab did not know the session on its branch as the page does; the mark's words could not be reached without a pointer. All four are fixed.

**A `gh` that is missing at start** is looked for again at every read, at most a minute apart on the page, and no answer without it is kept (`pulls.test.ts` "looks for a missing gh again…"). One case was left: when the login shell itself failed, or stayed silent for a minute, its host kept its own short `PATH` for as long as it ran. Now that shell is asked again after a minute (`src/shared/host/shell-env.ts`), in every host that asks at each use. The engine's environment for main and the daemon is still read once per start.

**Checks.** On `25176d9e95`, which has `ux-renewal` at `c290b37aa0` in it: types and lint, the unit suite, probes, docs and the two-build check are green in [run 51163432608](https://github.com/SSFSKIM/MAWS/actions/runs/51163432608). The five journeys of `e2e/pulls.spec.ts` pass on a GitHub Mac, and the picture journey with them, in [run 51163544190](https://github.com/SSFSKIM/MAWS/actions/runs/51163544190). That run tested the same commit with one script added to `package.json` to name the two files, which is not on the branch. The rest of `e2e:default`, `e2e:layout` and the other app groups were not run on this head. The `shell-env.ts` change came after the review and was not reviewed by another.

**Not verified.** Nothing of G3 ran against the real GitHub either. `gh` recovering after a slow start is tested with stand-ins, not in a running app. The keyboard and the names are asserted, not listened to with VoiceOver. A link in a session of another machine is held by its routing alone; two machines were not run.

## Residue

- A session that is stopped as MAWS quits: keep the person's stop on its record, and have an acquisition nobody asked for honour it (`docs/tech-debt-tracker.md`).
- `src/services/index/source.test.ts`, "4,000 discovered records": its bound is missed on this Mac under heavy load; it passes on GitHub.
