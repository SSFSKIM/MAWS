# Pull requests in the app: G1 and G2, as built

The account of phases G1 (reading) and G2 (acting) of [the design](2026-12-22-pull-requests-design.md), on branch `ux-github`, from its baseline `1c347838fa`. G3 (the tab in a session, links in messages, the row's mark) is not started: it needs `ux-session-tabs`. Every run named here used an invented GitHub; nothing was read from or written to a real repository with the login of this Mac.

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

The journeys are the four cases of `e2e/pulls.spec.ts`, in the app with a throwaway profile. The pictures are 11 scenes at 1440 and at 700 (the view then about 460 wide), light and dark.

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

- [Hosted run 51030439326](https://github.com/SSFSKIM/MAWS/actions/runs/51030439326) on `e8c7100447`: types, lint, the unit suite, probes and docs pass. Its `e2e:cross-build` was still waiting for a Mac when this was written. Two of its cases failed on earlier commits (run 50998677973), because the spec looked for the Projects tab in the older build's window; `ux-attention` has since changed those specs, and that is not confirmed here.
- On this Mac, the four journeys of `e2e/pulls.spec.ts` and the 11 pictured scenes pass on a build of the same sources.

## Not verified

- Nothing ran against the real GitHub, by rule. The queries were checked against GitHub's published schema, and the answers' shapes come from it and from T3 Code; a first look at a real repository is still owed.
- No real `gh` merged, queued or armed anything, and no pull request in a real merge queue was seen.
- "Tell the session" was run against a stand-in session in its tests, not a live one in the app.
- The narrow pictures show the view about 460 px wide. The 390 px of item 13 belongs to G3's tab.

## Residue

- A session that is stopped as MAWS quits: keep the person's stop on its record, and have an acquisition nobody asked for honour it (`docs/tech-debt-tracker.md`).
- `src/services/index/source.test.ts`, "4,000 discovered records": its bound is missed on this Mac under heavy load; it passes on GitHub.
